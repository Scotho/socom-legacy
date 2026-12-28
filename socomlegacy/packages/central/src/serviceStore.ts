import { CROSSROADS_XMAS, isMapVariant, mapVariant, type MapVariant } from '@s2u/archive/mapNames';
import { explicitPlaylist, validRotation } from '../../match/src/playlist';
import { LADDER_MIN_PLAYERS_AT_START, LADDER_MIN_PLAYERS_BEFORE_FOUR } from './ladderMinimum';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fchmodSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from 'node:worker_threads';
import type { StoreWriteAnswer, StoreWriteJob, StoreWriterFault } from './storeWriter';
import type { LoadoutStore } from './loadoutStore';
import type { GameCloseDetail } from './controlLink';
import { GAME_RECORD_FIELDS, gameStatsD, isVariantPositions, type GameDescriptor } from './lobby';
import { isBansShape } from '../../viewer/src/roomBans';
import { cleanAccountName, nameLookalikeKey } from '../../viewer/src/accountName';   // lane NAMES: the hold's fold, the room's cleaning
import { DELETED_NAME_HOLD_MS_ADAPTATION, isDeletedPlayerLabel, nextDeletedPlayerLabel, relabelDeletedPlayers, type DeletedName } from './deletedNames';

/**
 * SVC-04: the online services' persistence on our hosted box (research 131; R6: inside the match server's process),
 * on SQLite since the owner's OT.R37 (research 220).
 *
 * One SQLite database in the data directory (`services.sqlite`, through Node's built-in `node:sqlite`: no native
 * dependency). The store keeps the whole document in memory as before -- reads are copies of it -- and the database is
 * the durable truth: a change is applied to a draft that copies only the records it changes (NET-STORE, research 223
 * §5: the mirror's records are frozen), validated as a whole -- the changed records fully, the rest for their references
 * and uniqueness -- written as the rows that differ in one
 * `BEGIN IMMEDIATE` transaction, and only then becomes the store's state, so a refused or failed change leaves both the
 * memory and the database as they were. Every record is held at the original's widths (research 131 §2), checked in
 * code; the schema's CHECKs are a backstop. A legacy `services.json` (the store's JSON document before OT.R37) is
 * imported once, when the database has no schema yet, and never written, renamed or deleted. The store holds records,
 * not rules: who may disband, invite or post is each operation's (SVC-03, SVC-08, SVC-09, SVC-13, SVC-16), which maps a
 * {@link StoreError} to the Medius status the client reads (research 97 §1.3). It never logs.
 */

/** The legacy JSON document's name in the data directory (before OT.R37): imported once into the database, then left. */
export const SERVICE_STORE_FILE = 'services.json';
/** The database's name in the data directory (OT.R37). */
export const SERVICE_DB_FILE = 'services.sqlite';
/**
 * The database schema's version: a newer one is refused, never migrated silently (R131); an older one migrated forward.
 * Schema 3 (SVC-07, research 155 §4.2, §4.4) is the document's version 2: each account's `lastResult` and `lastAudit`.
 * Schema 4 (SVC-23a, research 264 §3) is the document's version 3: each account's `ratedOnce` and the store's `voids`.
 * Schema 5 (SVC-03a, W18.R9; research 132 §8) is the document's version 4: each remember token's chain, the chain's
 * birth and its rotated-out hashes (`RememberToken`).
 * Schema 6 (SVC-16, W18.R5; research 268 §2.5) is the document's version 5: each account's pending friend requests
 * (`FriendRequestRecord`, the table `friend_requests`).
 * Schema 7 (SA-11c RESULTS-IN-THE-STORE, the server split; the document still its version 5): the results' five files'
 * lines (`RESULTS_LINE_FILES`) in the table `results_lines`, each line's text as the file held it, in the file's order
 * -- so Litestream restores them with the accounts' marks to one moment, and the store's export (`exportResults`) is the
 * file byte for byte. An older store's files are imported at the open that migrates it (`importResultsFiles`).
 * Schema 9 (MS-4, the match stats plan; MS.R3, MS.R5, MS.R6; the spec's B2; product track, an adaptation; the document
 * still its version 5): the match rows a host's `matchRecord` parts make (`matches`, `match_rounds`, `match_players`,
 * `match_events`) and the hosts' replays persisted (`replays`), outside the document (`matchRows`, `./stats/matchRecords`);
 * the career record (`accounts.stats`) is never written from them.
 * Schema 10 (LCM-6b, the LIVE cards plan; LCM.R4, the owner's "can we do assists??", 2026-11-09; product track, an
 * adaptation; the document still its version 5): each seat's `assists` and `damage` and the match's `ff_lobby` and
 * `assists_tracked` (`SCHEMA_V10`), counted per match only -- never in the career record or the ladder.
 * Schema 11 (WM-3, the weekend sprint's region move; product track, an adaptation; the document still its version 5): a
 * match's region kept on the match (`matches.region`, `SCHEMA_V11`), so moving a host to another region relabels no past
 * match; an older store's matches backfilled once from `hosts.json` beside it (`backfillMatchRegions`).
 */
/**
 * The records' shape and the backup format's version. Version 2 (SVC-07, web sprint 22; research 155 §4.2, research 264
 * §2.1): every account holds `lastResult` (the high-water mark of the results applied to it) and `lastAudit` (the audit
 * entry of the result that set it). A version 1 document -- a legacy `services.json`, a backup, a schema 1 or 2 database
 * -- is migrated explicitly (`migrateDocument`; a database at open, after `MIGRATION_BACKUP_FILE` is written); any other
 * version is refused (R131: never migrated silently).
 *
 * Version 3 (SVC-23a, web sprint 22; research 264 §3): every account holds `ratedOnce` -- the one-way "rated once as a
 * non-ghost" flag the board's entry reads (OT.R33 call 5 (b), `LADDER_ENTRY_OWNER`), set by a result's change only, and
 * cleared only by a void that takes out the result that set it -- and the document holds `voids`, each void's record
 * (`VoidRecord`), written in the same change as the records the void restores. A version 2 document (a schema 3
 * database, a backup) is migrated explicitly the same way as version 1 (`migrateDocument`; a database at open after
 * `MIGRATION_BACKUP_V2_FILE` is written), each account's flag read from the audit ledger beside the store
 * (`ratedInLedger`).
 *
 * Version 4 (SVC-03a, web sprint 18, W18.R9; research 132 §8): every remember token carries its chain -- `chain`,
 * `chainBorn` and `retired` (`RememberToken`). A version 3 document (a schema 4 database, a backup) is migrated
 * explicitly the same way (`migrateDocument`; a database at open after `MIGRATION_BACKUP_V3_FILE` is written): each
 * token becomes the first of its own chain, `chain` its hash, `chainBorn` its `created`, nothing rotated out.
 *
 * Version 5 (SVC-16, web sprint 18, W18.R5; research 268 §2.5): every account holds `friendRequests` -- the friend
 * requests waiting for its answer, who asked and when (`FriendRequestRecord`), in the order asked. A version 4 document
 * (a schema 5 database, a backup) is migrated explicitly the same way (`migrateDocument`; a database at open after
 * `MIGRATION_BACKUP_V4_FILE` is written): every account with none pending.
 */
export const SERVICE_STORE_VERSION = 5;
/**
 * The backup a schema 1 or 2 database's migration writes beside it before migrating (research 131 §5's format, at the
 * document's version 1, as that store would have written it): taken in the open that migrates, and never again.
 */
export const MIGRATION_BACKUP_FILE = 'services.v1.backup';
/** SVC-23a: the backup a schema 3 database's migration writes beside it first, at the document's version 2 (as above). */
export const MIGRATION_BACKUP_V2_FILE = 'services.v2.backup';
/** SVC-03a: the backup a schema 4 database's migration writes beside it first, at the document's version 3 (as above). */
export const MIGRATION_BACKUP_V3_FILE = 'services.v3.backup';
/** SVC-16: the backup a schema 5 database's migration writes beside it first, at the document's version 4 (as above). */
export const MIGRATION_BACKUP_V4_FILE = 'services.v4.backup';
/**
 * SA-11c: the backup a schema 6 database's migration writes beside it first, at the document's version 5 -- the
 * document is unchanged by schema 7, so an older build restores it (`ServiceStore.restore`), and `ledger export --files`
 * gives it the results' files back.
 */
export const MIGRATION_BACKUP_V5_FILE = 'services.v5.backup';

/**
 * SA-11c: the results' five files whose lines schema 7 keeps (`results_lines.file`): the journal, the audit ledger, the
 * dead letters, the flags and the host results' proofs (`stats/results.ts`, `stats/signals.ts` name each). In this
 * order the import reads them.
 */
export const RESULTS_LINE_FILES = ['results.journal', 'results.audit', 'results.dead', 'results.flags', 'results.hosts'] as const;
export type ResultsLineFile = (typeof RESULTS_LINE_FILES)[number];
const isResultsLineFile = (f: string): f is ResultsLineFile => (RESULTS_LINE_FILES as readonly string[]).includes(f);
/** SA-11c: the directory an older store's results files are moved into once imported (`<prefix><ms>`), never deleted. */
export const RESULTS_IMPORTED_DIR_PREFIX = 'results-imported-';
/**
 * The audit ledger beside the store (research 155 §4.2; SVC-07's `results.ts` appends it, re-exporting this name): read
 * here by the version 3 migration, for each account's rated-once flag (`ratedInLedger`), and appended here by a restore's
 * marker (SVC-23g, `RestoreLine`).
 */
export const RESULTS_AUDIT_FILE = 'results.audit';

/**
 * SVC-23g (web sprint 18, W18.R3; research 264 §5.6, §7): a restore's marker in the audit ledger -- the restore's time, the
 * database's new instance (`meta.instance`, written by every restore) and each restored account's mark (its `lastResult`'s
 * counter; an account the marker does not name was restored with none). A reader of the ledger passes by every line
 * before the marker that is not of the restored history (`stats/void.ts`'s `readLedger`): those are the abandoned
 * history's, which the restore took out of the records and the ledger, append-only, keeps. The server's own bookkeeping:
 * the original keeps no ledger (research 264 §5.5).
 *
 * Crash-safe: the restore writes the marker as owed in the meta table (`RESTORES_OWED_META`) in the same transaction as
 * the rows, so it names a restore that happened; it is appended after the commit by whichever comes first -- the restore
 * itself, or the next open's reconciliation (`ResultsWorker.reconcile`; the void's CLI at its open) -- through
 * `ServiceStore.settleRestores`, which then clears it. An append is idempotent: a marker the ledger holds already (the
 * same instance) is not appended again. Nothing in the document or a backup: the meta table is neither.
 */
export interface RestoreLine {
  kind: 'restore';
  /** Ms, the restore's clock (people's time; never the order). */
  at: number;
  /** The database's instance the restore wrote: the marker's identity, so an append is made once. */
  instance: string;
  /**
   * Each restored account with a mark, by id: the counter of its `lastResult`; a retired profile's scoring row the restore
   * keeps (`retired_results`) is named the same way (Codex C49 finding 5).
   */
  marks: { account: number; seq: number }[];
}

/** SVC-23g: the meta key of the restore markers owed to the ledger (a JSON array of `RestoreLine`, in the restores' order). */
export const RESTORES_OWED_META = 'restores_owed';

/**
 * The meta key of the ladder's four-human cutoff (`ladderMinimum.ts`; product track, the owner's rule): the epoch ms of
 * the store's first open by central with the release carrying it. The owner's answer to OWNER-QUEUE 25 (2026-11-21,
 * "From the deploy": "A cutoff at Sunday's deploy: only matches after it count; old ones don't appear."). Written once,
 * INSERT OR IGNORE at central's start only (`StoreOptions.recordLadderFourFrom`; `recordLadderFourFrom`), never by `setMeta` (which overwrites): a restart, a redeploy,
 * a rollback then a redeploy keep the first value for good. A backup's restore keeps the meta table, so the key with it;
 * a database file from before that first start (no key) records it again at its next open. The first start against the
 * production database fixes it, whoever starts it -- a smoke start of the release on it fixes it then (deploy/README.md).
 */
export const LADDER_FOUR_FROM_META = 'ladderFourFrom';

/**
 * OWNER-QUEUE 25: the cutoff a store reads while its meta table has no `LADDER_FOUR_FROM_META` (central has not started
 * on it with this code): +Infinity, so no match's start is at or after it -- five on every path, the safe side.
 */
export const LADDER_FOUR_UNRECORDED = Number.POSITIVE_INFINITY;

/**
 * SA-6 (the server split, SA.R21 (c)): the meta key holding the next game id not yet reserved (`reserveGameIds`). The room
 * service's ids restarted at 1 with the process (`lobby.ts`'s counter); a host outlives central's restart, so an id is
 * never handed out twice. Outside the document, as the restore markers are: a restore keeps the meta table, so ids go on
 * past one. A product-track adaptation.
 */
export const NEXT_GAME_ID_META = 'next_game_id';

/**
 * SA-8a (the server split, SA.R23 (1); the seat's answer 3 to SA-8's step 1): the meta keys of a placed game's split
 * rows, one a game -- `split.game.<id>`, a JSON object -- written only under `SPLIT=1` (a local game writes none, so the
 * local path's database is as before). SA-8a's part is the **seen keys**: each host result the intake decided on, by its
 * natural key, with its outcome. Outside the document, as `NEXT_GAME_ID_META`: no schema version moves, and a restore
 * keeps them (a result seen is never taken again). A product-track adaptation; SA-8b adds the game's placement history
 * and its ever-held set to the same row.
 */
export const SPLIT_GAME_META_PREFIX = 'split.game.';

/** SA-8a: a host result's natural key (SA.R23 (1)): the host, the game, the match's serial and start, and the round or `'end'`. */
export interface HostResultKey { hostId: string; game: number; serial: number; startedAt: number; key: number | 'end' }
/** SA-8a: what central decided on a host result: journaled for the worker, or refused (dead-lettered, or a guest's). */
export type HostResultOutcome = 'journaled' | 'refused';
/**
 * SA-8b: a journaled result's place in its match, for the per-game sequence (SA.R23 (3)): the rounds played (the round,
 * or the match result's count) and each side's round wins after it. SA-33 RESULT-TIME (the release review's B2): a
 * round's `roundMs`, the length central took (`hostResults.ts`: a game's play time, and a match's rounds' end, are
 * bounded by central's clock); none on a match result, a guest's round, or a row an older build wrote (counted as 0).
 */
/** SA-52: `emptied` -- a round a leave emptied a side of (`Room.reportEmptied`): its match ends there (`sequenceRefusal`). */
/**
 * OT.R85 (LATER 1573): `humans` -- on round 1's row only, the humans central counted for it (the greater of round 1's start
 * and its end), which the later results of its match count by (`hostResults.ts`); none on any other row, a guest's round
 * 1 or a row an older build wrote (the start lists then).
 */
export interface HostResultFacts { roundsPlayed: number; seal: number; terrorist: number; roundMs?: number; emptied?: true; humans?: number }
/**
 * SA-8a: a seen key's row: its outcome and when it was written (the store's caller's clock); SA-8b: a journaled one's
 * facts. P3's review F3: `reason: 'guest'` -- a round refused whole for a guest's seat (as the local worker refuses it),
 * consumed for the game's sequence (its facts kept, no account named).
 */
export interface HostResultSeen {
  outcome: HostResultOutcome; at: number; facts?: HostResultFacts; reason?: HostResultReason;
  /**
   * SA-8c (the review's F1): a key refused at the facts check -- the digest of the signature central refused
   * (`hostResults.ts` `resultSigDigest`); an operator's resend of the key is judged again only with these bytes.
   */
  sig?: string;
  /**
   * SA-8e (the mid-lane review's 3.3): refused past the host's dead-letter bound -- no body kept (`results.dead`), only
   * this row and its reason (at most `SPLIT_BOUNDED_WHY_MAX` characters), so a resend is judged as any refused key's.
   */
  bounded?: { why: string };
}

/**
 * An adaptation (SA-8e): the most bounded rows (`HostResultSeen.bounded`) a game's split row keeps -- the dead-letter
 * bound keeps a host's refusals from filling `results.dead`, and this keeps the rows written in their place from growing
 * a game's row without end (a host's own placed games only, N1). Past it a refusal writes nothing, as before SA-8e.
 */
export const SPLIT_BOUNDED_ROWS_MAX_ADAPTATION = 256;

/**
 * BOTS-LAND (H315's defence in depth), an adaptation: the most bot-match serials a game's split row keeps
 * (`SplitGame.bots`, `noteBotMatch`) -- the latest kept, the oldest let go past it, so a host reporting ever new serials
 * cannot grow a game's row without end.
 */
export const SPLIT_BOT_MATCHES_MAX_ADAPTATION = 64;
/** SA-8e: the most characters of a bounded row's reason kept. */
export const SPLIT_BOUNDED_WHY_MAX = 120;
/**
 * An adaptation (SA-8e): the most unread digests a held game's hold keeps (`SplitResendHold.unread`) -- an unreadable
 * report holds its game past the dead-letter bound too, so a host's flood of them stops here; past it the game stays
 * held and the new digest is not kept (that report's resend is then refused as never refused).
 */
export const SPLIT_RESEND_UNREAD_MAX_ADAPTATION = 256;
/**
 * Why a key was refused (P3's review F3, P4's review M1): `guest` -- a round seating a guest, consumed for the sequence;
 * `refused` -- a facts check refused it, so its match ends there (the rounds after it refused, `sequenceRefusal`).
 */
export type HostResultReason = 'guest' | 'refused';

/**
 * SA-8b: how a placed game ended (SA.R23 (3), the seat's answer Q2): a normal close, or its host gone. SA-44
 * RESTART-RESULTS (Q2 amended, SA-18's cut case 2a): `host restarted` -- missing from its host's hello inside the grace
 * (its process gone with its supervisor's restart), `lostAt` the time central lost the host's link (or, missing at
 * the host's first hello after central's own restart, the time of that hello): its results counted
 * inside `RESULTS_ACCEPT_MS` only for rounds ended before it (`hostResults.ts`). LATER 537 (product track, an adaptation:
 * our record; nothing the game does changes): a close its host reports for a process that died (`crashed`) or failed
 * (`failed`) keeps `endDetail` beside its end (its `kind`, the exit's code, signal and fatal). LATER 550 (product track):
 * that end is `host: crashed` / `host: failed` -- 537's review F2's one-release soak (537 wrote `normal` with the detail,
 * as a central before 537 refuses an unknown end) done once 537 is on main (v0.3.11); 537's row check reads these, so a
 * rollback to 537's release still opens them, one to a release before 537 does not (HAZARDS). Every reader takes them
 * as a normal close (only `host gone` and `host restarted` are read apart, `hostResults.ts`).
 */
export type PlacementEnd = 'normal' | 'host gone' | 'host restarted' | 'host: crashed' | 'host: failed';
/**
 * LATER 537's review F2: the ends a row may carry -- `PlacementEnd`'s. 537 read LATER 550's `host: crashed` /
 * `host: failed` ahead of their writing, so a rollback from 550's release to 537's still opens 550's rows; 550 writes
 * them, and still reads 537's `normal` rows with an `endDetail`.
 */
const PLACEMENT_ENDS_READ: readonly unknown[] = ['normal', 'host gone', 'host restarted', 'host: crashed', 'host: failed'];
/** LATER 537's review F2: a stored end's detail -- the host's close's (`GameCloseDetail`) and its kind. */
export type PlacementEndDetail = GameCloseDetail & { kind: 'crashed' | 'failed' };
/**
 * LATER 537's review F5: the bounds of a stored detail's signal and fatal -- the control link's (`GAME_CLOSE_SIGNAL_PATTERN`,
 * `GAME_CLOSE_FATAL_PATTERN`), written again here (the store takes no value from the link), pinned equal by
 * `hostConstants.test.ts`.
 */
export const END_DETAIL_SIGNAL_PATTERN = /^SIG[A-Z0-9]{1,12}$/;
export const END_DETAIL_FATAL_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/**
 * SA-8b: a placed game's history (SA.R23 (3)) -- the host it was placed on, when, central's facts of its record (the
 * password, the rounds and the round's seconds, resolved), and when and how it ended.
 */
export interface SplitPlacement {
  hostId: string; placedAt: number; password: boolean; rounds: number; roundSeconds: number; endedAt?: number; endReason?: PlacementEnd;
  /** SA-44: a `host restarted` end's -- when central lost its host's link (`Directory.goneSince` at the drop), or its first hello after central's own restart. */
  lostAt?: number;
  /**
   * LATER 537 (its review F2), 550: a `host: crashed` / `host: failed` end's (a `normal` one's in a row 537 wrote) -- the
   * kind and the exit's detail its host sent (code and signal null when it sent none, an older host's).
   */
  endDetail?: PlacementEndDetail;
  /** SA-21: the door its host answered and the map's stem -- what a restarted central needs to hand the game out again. */
  door?: string; stem?: string;
  /** Central's immutable playlist eligibility at placement. Absent on legacy or entirely ranked playlists.
   * In a mixed playlist an abandoned match can restart on the same slot. Bind each live serial to its actual slot. */
  rankedSlots?: boolean[];
  matchSlots?: Record<string, number>;
}

/** Product adaptation. Delayed results use the recorded slot even after the game descriptor is gone.
 * Mixed playlists with no observation for this serial cannot earn points. */
export function rankedPlacementMatch(placement: SplitPlacement | null | undefined, serial: number): boolean {
  const slots = placement?.rankedSlots;
  if (!slots) return true;
  const index = placement?.matchSlots?.[serial];
  return index !== undefined && slots[index] === true;
}

/** SA-21: a placement still open at central's open, as the rebuild reads it (`ServiceStore.openPlacements`). */
export interface OpenPlacement { game: number; placement: SplitPlacement; descriptor: GameDescriptor | null; held: Record<string, HeldAs> }
/** SA-8b: an account ever held in a game: 0 as a player, 1 as a watcher (a player once is a player). */
export type HeldAs = 0 | 1;

/**
 * SA-8c RESULT-RESEND: a placed game's hold for an operator's resend -- when central first refused one of its host's
 * results (`since`: the hold, and the rows, last `RESULTS_RESEND_KEEP_MS_ADAPTATION` past it), and (`unread`) each
 * report central could not read, by its signature's digest, with when (a resend of those bytes may be read again after a
 * fix). The review's F1: a key refused at the facts check keeps its own refused digest on its row (`HostResultSeen.sig`),
 * never here, so no other refusal's bytes unlock it. The review's F3, the two ways a key with no row is taken: `retried`
 * -- each key central answered `retry` while the game was held (`serial startedAt key`), with the digest of the bytes it
 * asked to retry (at most `SPLIT_RESEND_RETRIED_MAX_ADAPTATION`); `released` -- by match (`serial startedAt`), the keys
 * whose resend was counted after a refusal (a round set aside behind one follows it). The re-check's finding 1:
 * `recovered` -- by match, every key a resend counted; a retried key is taken only when its gap's predecessor is one.
 */
export interface SplitResendHold {
  since: number;
  unread: Record<string, number>;
  retried: Record<string, string>;
  released: Record<string, (number | 'end')[]>;
  recovered: Record<string, (number | 'end')[]>;
}

/**
 * An adaptation (SA-8c, the review's F3): the most retried keys a held game records -- past any honest game's (a match's
 * rounds and its result, a few matches a game), so a host that sends rounds out of order on purpose cannot grow the
 * row without bound; past it a retry is not recorded (logged), and that key's resend is refused.
 */
export const SPLIT_RESEND_RETRIED_MAX_ADAPTATION = 256;

/**
 * SA-8a: a game's split row (`SPLIT_GAME_META_PREFIX`) as stored: its seen keys by `seenKeyText`; SA-8b its history and
 * ever-held set; SA-8c its resend hold; SA-21 its lobby game's descriptor (`GameDescriptor`: the passwords salted hashes).
 */
interface SplitGameRow {
  seen: Record<string, HostResultSeen>; placement?: SplitPlacement; held?: Record<string, HeldAs>; resend?: SplitResendHold;
  /** SA-21: the descriptor as stored -- exactly an older build's four keys (`isDescriptor`), never its `lobbyId`. */
  descriptor?: Omit<GameDescriptor, 'lobbyId'>;
  /**
   * LATER 820 (the batch review's finding 2): the game's share id, the row's own field beside `descriptor` -- never inside
   * it, where an older build's strict key set would refuse the row on a rollback; an older build's `readSplitGame` keeps
   * only the fields it knows, so it reads this row and drops the id at its next write. Merged into the descriptor the
   * store hands back (`descriptorOf`). Absent in an older build's row.
   */
  lobbyId?: string;
  /** BOTS-LAND: the bot-match serials (`SplitGame.bots`). */
  bots?: number[];
  /** SA-21b: a placed forge lobby's own state, never a `placement` (the results intake refuses its game as not placed). */
  forge?: StoredForgeLobby;
}

/**
 * SA-21b FORGE-RESTART (the server split; product track, an adaptation): a placed forge lobby kept on its split row's
 * `forge` field -- written at its placement and at each change (`ForgeLobbies`), its saves before any push of what they
 * hold -- so a restarted central makes it again (`openForgeLobbies`), and deleted with the lobby at its end
 * (`endForgeLobby`). Never a `placement`: the results intake reads none and refuses a result naming its game.
 *
 * The seat's narrow amendment of FG.R19 and FG-48a, for placed lobbies only (the forge seat's word with the controller's,
 * 2026-10-19): the layout's JSON and the password's hash are kept here, for the lobby's life and no longer. What the forge
 * seat's FG.R21 asks: **no seat and no guest** -- no `Guest-<n>` name, no guest's (negative) id, no seat's name; only the
 * layout, the hashes, the lobby's own name and settings, and accounts' ids (the host's name is read from the store).
 */
export interface StoredForgeLobby {
  /** The lobby's id as its pages hold it (`forgeLobby.ts`: 12 random bytes, base64url). */
  id: string;
  name: string; listed: boolean; created: number;
  /** The layout's JSON (FG.R19's, at most `SPLIT_FORGE_LAYOUT_MAX_BYTES`), parsed and bounded again at the rebuild. */
  layout: string;
  /** Where it runs: the host, the door its host answered, the base's stem its placement named. */
  hostId: string; door: string; stem: string;
  /** The host's account id (an account's: a guest-hosted lobby is never kept). */
  host: number;
  /** The create's host ticket's SHA-256, hex; null once handed on (the old ticket proves nothing). Never the ticket. */
  ticket: string | null;
  /** FG-48a's scrypt hash, salt and key hex; null for an open lobby. Never the password. */
  password: { salt: string; hash: string } | null;
  /** The accounts admitted, barred, and signed a player's or a watcher's forge token (the trust bound): ids, ascending, no guest's. */
  admitted: number[]; barred: number[]; signed: number[]; watching: number[];
  lockRev: number; lockEpoch: number;
  /** Central's last hand-on choice (its number, the seat's room id, its account), until a report shows it answered; null none. */
  decided: { seq: number; seat: number | null; account: number | null } | null;
  /**
   * SA-21b's review F1: its kicks not yet answered by its host (each its number, the seat, the account it names -- none, or
   * an account's, never a guest's -- and the accounts counted the host's own), written before their push: pushed again at
   * the welcome after a restart, so a late answer still bars. F3: the highest kick number it used (a restart's next past it).
   */
  kicks: { req: number; seat: number; account: number | null; own: number[] }[];
  kickReqHigh: number;
  /** When central last wrote it or heard its host report it (the orphan sweep's `FORGE_LOBBY_IDLE_MS`). */
  heard: number;
  /**
   * FX-14a's flag, TOLERATED ahead of its release (V21.R6; the Forge export sprint's FX.R5; a browser adaptation, no
   * original): a later release's host allows keyboard and mouse. This build writes no `kbm` and acts on none; it only
   * READS a row that holds one, so a rollback from the release that writes it keeps every kept lobby.
   */
  kbm?: boolean;
}

/** SA-21b: FG.R19's `FORGE_LAYOUT_MAX_BYTES` (`forgeLobby.ts`, pinned equal): the most a kept layout weighs. */
export const SPLIT_FORGE_LAYOUT_MAX_BYTES = 512 * 1024;

const isAccountIds = (a: unknown): boolean => Array.isArray(a) && a.every((x) => Number.isSafeInteger(x) && (x as number) >= 1);

/**
 * SA-21b: whether a kept forge lobby reads -- every field of its kind, no other, and no guest's id anywhere. FX-14a's
 * tolerant check: and `kbm`, optional (a row without it reads as before), a boolean when there.
 */
function isForgeLobby(f: unknown): f is StoredForgeLobby {
  const x = f as Partial<StoredForgeLobby> | null;
  if (typeof x !== 'object' || x === null || Array.isArray(x) || !sameKeys(x, [
    'id', 'name', 'listed', 'created', 'layout', 'hostId', 'door', 'stem', 'host', 'ticket', 'password',
    'admitted', 'barred', 'signed', 'watching', 'lockRev', 'lockEpoch', 'decided', 'heard', 'kicks', 'kickReqHigh',
    ...(Object.prototype.hasOwnProperty.call(x, 'kbm') ? ['kbm'] : []),
  ])) return false;
  if (Object.prototype.hasOwnProperty.call(x, 'kbm') && typeof x.kbm !== 'boolean') return false;
  const d = x.decided;
  return typeof x.id === 'string' && /^[A-Za-z0-9_-]{16}$/.test(x.id)
    && typeof x.name === 'string' && x.name.length >= 1 && x.name.length <= 32 && /^[\x20-\x7e]+$/.test(x.name)
    && typeof x.listed === 'boolean' && Number.isSafeInteger(x.created) && Number.isSafeInteger(x.heard)
    && typeof x.layout === 'string' && Buffer.byteLength(x.layout, 'utf8') <= SPLIT_FORGE_LAYOUT_MAX_BYTES
    && typeof x.hostId === 'string' && /^[A-Za-z0-9_-]{43}$/.test(x.hostId)
    && typeof x.door === 'string' && x.door.length >= 1 && x.door.length <= 256
    && typeof x.stem === 'string' && /^[A-Z0-9_]{1,16}$/.test(x.stem)
    && Number.isSafeInteger(x.host) && (x.host as number) >= 1
    && (x.ticket === null || (typeof x.ticket === 'string' && /^[0-9a-f]{64}$/.test(x.ticket)))
    && isPass(x.password)
    && isAccountIds(x.admitted) && isAccountIds(x.barred) && isAccountIds(x.signed) && isAccountIds(x.watching)
    && Number.isSafeInteger(x.lockRev) && (x.lockRev as number) >= 0 && Number.isSafeInteger(x.lockEpoch) && (x.lockEpoch as number) >= 0
    && (d === null || (typeof d === 'object' && d !== undefined && !Array.isArray(d) && sameKeys(d, ['seq', 'seat', 'account'])
      && Number.isSafeInteger(d.seq) && d.seq >= 0 && (d.seat === null || Number.isSafeInteger(d.seat))
      && (d.account === null || (Number.isSafeInteger(d.account) && d.account >= 1))))
    && Array.isArray(x.kicks) && x.kicks.every((k) => typeof k === 'object' && k !== null && !Array.isArray(k) && sameKeys(k, ['req', 'seat', 'account', 'own'])
      && Number.isSafeInteger(k.req) && k.req >= 1 && Number.isSafeInteger(k.seat)
      && (k.account === null || (Number.isSafeInteger(k.account) && k.account >= 1)) && isAccountIds(k.own))
    && Number.isSafeInteger(x.kickReqHigh) && (x.kickReqHigh as number) >= 0;
}

/** SA-8b: a game's split row as the intake reads it. */
export interface SplitGame {
  placement: SplitPlacement | null;
  /** Every account central admitted or a host held there, by id: 0 a player, 1 a watcher. */
  held: Record<string, HeldAs>;
  seen: { key: HostResultKey; seen: HostResultSeen }[];
  /** SA-8c: the game's resend hold, or null when none of its results was refused. */
  resend: SplitResendHold | null;
  /** SA-21: the game's lobby descriptor as its placement and its changes left it, or null. */
  descriptor: GameDescriptor | null;
  /**
   * BOTS-LAND (H315's defence in depth): the match serials during which the game's host reported CPUs in a launched
   * report (`noteBotMatch`), ascending; absent when none. The intake refuses their results (`hostResults.ts`, `bots`).
   */
  bots?: number[];
}

/** SA-21: a kept password's shape (`lobby.ts` `GamePassword`): a salt and a hash, both hex; never a plaintext. */
const isHex = (v: unknown, digits: number): boolean => typeof v === 'string' && v.length === digits && /^[0-9a-f]+$/.test(v);
const isPass = (p: unknown): boolean => p === null || (typeof p === 'object' && p !== null && !Array.isArray(p)
  && Object.keys(p).length === 2 && isHex((p as { salt?: unknown }).salt, 32) && isHex((p as { hash?: unknown }).hash, 64));

/**
 * SA-21: whether a stored descriptor reads (`GameDescriptor` without its `lobbyId`): exactly its four keys, its record an
 * object with its id, the passwords kept hashes, the banned ids. LATER 820's share id is the row's own field, never one of
 * these (the batch review's finding 2: an older build refuses a fifth key).
 */
function isDescriptor(d: unknown, game: number): d is Omit<GameDescriptor, 'lobbyId'> {
  const x = d as Partial<GameDescriptor> | null;
  if (typeof x !== 'object' || x === null || Array.isArray(x) || !sameKeys(x, ['record', 'gamePass', 'spectatorPass', 'banned'])) return false;
  return isGameRecord(x.record, game) && isPass(x.gamePass) && isPass(x.spectatorPass)
    && Array.isArray(x.banned) && x.banned.every((a) => Number.isSafeInteger(a));
}

/**
 * LATER 820: the descriptor a row hands back for a restore -- the stored one with the row's share id merged in (whether it
 * is a share id's form is `RoomService.restoreGame`'s to judge, so an odd one costs the game a fresh id, never its row) --
 * or null when none is kept.
 */
const descriptorOf = (row: SplitGameRow): GameDescriptor | null => (row.descriptor
  ? { ...structuredClone(row.descriptor), ...(row.lobbyId !== undefined ? { lobbyId: row.lobbyId } : {}) }
  : null);

/** Whether `o` has exactly the keys `keys`, no more and no fewer. */
const sameKeys = (o: object, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(o, k));
};

/** SA-21 (the review's F2): a stored game record -- exactly `GAME_RECORD_FIELDS`' keys, each of its kind, its id the row's. */
function isGameRecord(r: unknown, game: number): boolean {
  if (typeof r !== 'object' || r === null || Array.isArray(r)) return false;
  const rec = r as Record<string, unknown>;
  if (!sameKeys(r, [...Object.keys(GAME_RECORD_FIELDS), ...('rotation' in rec ? ['rotation'] : []), ...('variants' in rec ? ['variants'] : []),
    ...('bans' in rec ? ['bans'] : [])])) return false;
  // ROOM-BANS: the create's bans, as kept -- their SHAPE alone, never today's bannable set, so a later release with fewer
  // bannable items reads every saved game still (the room's `roomBans` drops an id no longer bannable; research 463 §7)
  if ('bans' in rec && !isBansShape(rec.bans)) return false;
  if ('variants' in rec && !isVariantPositions(rec.variants)) return false;   // DAY-5a: the create's variant positions, as kept
  if ('rotation' in rec) {
    if (typeof rec.gameStats !== 'string' || !Number.isSafeInteger(rec.gameLevel)) return false;   // before the text it is put in
    const maps = explicitPlaylist(gameStatsD(rec.gameStats), `MP${rec.gameLevel}`);
    if (!validRotation(rec.rotation, maps.length) || maps[rec.rotation.index] !== `MP${rec.gameLevel}`) return false;
  }
  if (rec.mediusWorldId !== game) return false;
  return Object.entries(GAME_RECORD_FIELDS).every(([k, kind]) => {
    const v = rec[k];
    return kind === 'text' ? typeof v === 'string' : kind === 'room' ? v === null || Number.isSafeInteger(v) : Number.isSafeInteger(v);
  });
}

/** SA-8a: a seen key's text within its game's row: the host, the serial, the start and the round or `end`, space-separated. */
const seenKeyText = (k: HostResultKey): string => `${k.hostId} ${k.serial} ${k.startedAt} ${k.key}`;
/** SA-8b: a seen key's text read back. */
function seenKeyOf(game: number, text: string): HostResultKey | null {
  const [hostId, serial, startedAt, key, more] = text.split(' ');
  if (more !== undefined || !hostId || !serial || !startedAt || !key) return null;
  return { hostId, game, serial: Number(serial), startedAt: Number(startedAt), key: key === 'end' ? 'end' : Number(key) };
}

function isHostResultKey(k: HostResultKey): boolean {
  return typeof k.hostId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(k.hostId) && Number.isSafeInteger(k.game) && k.game >= 1
    && Number.isSafeInteger(k.serial) && k.serial >= 1 && Number.isSafeInteger(k.startedAt) && k.startedAt >= 0
    && (k.key === 'end' || (Number.isSafeInteger(k.key) && k.key >= 1));
}

/**
 * LATER 537: a stored end's detail as the control link reads it (`readCloseDetail`: a code, a signal's name, an
 * identifier) and its kind (`crashed`, `failed`), its members only -- anything else is a corrupt row (review F4 (c)).
 */
function isEndDetail(d: unknown): d is PlacementEndDetail {
  if (typeof d !== 'object' || d === null || Array.isArray(d)) return false;
  const x = d as Record<string, unknown>;
  return Object.keys(x).every((k) => k === 'code' || k === 'signal' || k === 'fatal' || k === 'kind')
    && (x.kind === 'crashed' || x.kind === 'failed')
    && (x.code === null || Number.isSafeInteger(x.code))
    && (x.signal === null || (typeof x.signal === 'string' && END_DETAIL_SIGNAL_PATTERN.test(x.signal)))
    && (x.fatal === undefined || (typeof x.fatal === 'string' && END_DETAIL_FATAL_PATTERN.test(x.fatal)));
}

function readSplitGame(db: Db, game: number): SplitGameRow {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(`${SPLIT_GAME_META_PREFIX}${game}`) as { value: string } | undefined;
  if (row === undefined) return { seen: {} };
  let x: unknown;
  try { x = JSON.parse(row.value); } catch { throw new StoreError('corrupt', `the split row of game ${game}`); }
  const seen = (x as { seen?: unknown } | null)?.seen;
  if (typeof seen !== 'object' || seen === null || Array.isArray(seen)) throw new StoreError('corrupt', `the split row of game ${game}`);
  for (const v of Object.values(seen as Record<string, unknown>)) {
    const s = v as Partial<HostResultSeen> | null;
    if (typeof s !== 'object' || s === null || (s.outcome !== 'journaled' && s.outcome !== 'refused') || !Number.isSafeInteger(s.at)) {
      throw new StoreError('corrupt', `the split row of game ${game}`);
    }
    if (s.reason !== undefined && s.reason !== 'guest' && s.reason !== 'refused') throw new StoreError('corrupt', `the split row of game ${game}`);
    if (s.sig !== undefined && (typeof s.sig !== 'string' || s.sig === '')) throw new StoreError('corrupt', `the split row of game ${game}`);
    const b = s.bounded as { why?: unknown } | undefined;
    if (b !== undefined && (typeof b !== 'object' || b === null || Object.keys(b).length !== 1 || typeof b.why !== 'string' || b.why.length > SPLIT_BOUNDED_WHY_MAX)) {
      throw new StoreError('corrupt', `the split row of game ${game}`);
    }
    const f = s.facts;
    if (f !== undefined && (typeof f !== 'object' || f === null || !Number.isSafeInteger(f.roundsPlayed) || !Number.isSafeInteger(f.seal) || !Number.isSafeInteger(f.terrorist)
      || (f.roundMs !== undefined && (!Number.isSafeInteger(f.roundMs) || f.roundMs < 0)) || (f.emptied !== undefined && f.emptied !== true)
      || (f.humans !== undefined && (!Number.isSafeInteger(f.humans) || f.humans < 0)))) {
      throw new StoreError('corrupt', `the split row of game ${game}`);
    }
  }
  const parsed = x as Partial<SplitGameRow>;
  const p = parsed.placement;
  if (p !== undefined && (typeof p !== 'object' || p === null || typeof p.hostId !== 'string' || !Number.isSafeInteger(p.placedAt) || typeof p.password !== 'boolean'
    || !Number.isSafeInteger(p.rounds) || !Number.isSafeInteger(p.roundSeconds) || (p.endedAt !== undefined && !Number.isSafeInteger(p.endedAt))
    || (p.endReason !== undefined && !PLACEMENT_ENDS_READ.includes(p.endReason))
    || (p.lostAt !== undefined && !Number.isSafeInteger(p.lostAt))
    || (p.endDetail !== undefined && !isEndDetail(p.endDetail))
    || (p.rankedSlots !== undefined && (!Array.isArray(p.rankedSlots) || p.rankedSlots.length < 1 || p.rankedSlots.length > 32
      || !p.rankedSlots.every((x) => typeof x === 'boolean')))
    || (p.matchSlots !== undefined && (!p.rankedSlots || typeof p.matchSlots !== 'object' || p.matchSlots === null || Array.isArray(p.matchSlots)
      || Object.keys(p.matchSlots).length > SPLIT_BOT_MATCHES_MAX_ADAPTATION
      || !Object.entries(p.matchSlots).every(([serial, index]) => /^[1-9][0-9]*$/.test(serial) && Number.isSafeInteger(Number(serial))
        && Number.isSafeInteger(index) && index >= 0 && index < p.rankedSlots!.length)))
    || (p.door !== undefined && typeof p.door !== 'string') || (p.stem !== undefined && typeof p.stem !== 'string'))) throw new StoreError('corrupt', `the split row of game ${game}`);
  const held = parsed.held;
  if (held !== undefined && (typeof held !== 'object' || held === null || Array.isArray(held) || !Object.values(held).every((j) => j === 0 || j === 1))) {
    throw new StoreError('corrupt', `the split row of game ${game}`);
  }
  const r = parsed.resend as Partial<SplitResendHold> | undefined;
  const isMap = (m: unknown): m is Record<string, unknown> => typeof m === 'object' && m !== null && !Array.isArray(m);
  const keysOk = (m: unknown): boolean => m === undefined || (isMap(m) && Object.values(m).every((ks) => Array.isArray(ks)
    && ks.every((k) => k === 'end' || (Number.isSafeInteger(k) && (k as number) >= 1))));
  if (r !== undefined && (typeof r !== 'object' || r === null || !Number.isSafeInteger(r.since) || !isMap(r.unread)
    || !Object.values(r.unread).every((t) => Number.isSafeInteger(t))
    || (r.retried !== undefined && (!isMap(r.retried) || !Object.values(r.retried).every((d) => typeof d === 'string')))
    || !keysOk(r.released) || !keysOk(r.recovered))) {
    throw new StoreError('corrupt', `the split row of game ${game}`);
  }
  const resend: SplitResendHold | undefined = r
    ? { since: r.since!, unread: r.unread!, retried: r.retried ?? {}, released: r.released ?? {}, recovered: r.recovered ?? {} }
    : undefined;
  const descriptor = parsed.descriptor;
  if (descriptor !== undefined && !isDescriptor(descriptor, game)) throw new StoreError('corrupt', `the split row of game ${game}`);
  const lobbyId = parsed.lobbyId;                                        // LATER 820: a text when present
  if (lobbyId !== undefined && typeof lobbyId !== 'string') throw new StoreError('corrupt', `the split row of game ${game}`);
  const forge = parsed.forge;                                            // SA-21b
  if (forge !== undefined && (!isForgeLobby(forge) || p !== undefined)) throw new StoreError('corrupt', `the split row of game ${game}`);
  const bots = parsed.bots;                                              // BOTS-LAND: the bot-match serials
  if (bots !== undefined && (!Array.isArray(bots) || bots.length > SPLIT_BOT_MATCHES_MAX_ADAPTATION
    || !bots.every((s) => Number.isSafeInteger(s) && s >= 0))) throw new StoreError('corrupt', `the split row of game ${game}`);
  return {
    seen: seen as Record<string, HostResultSeen>, ...(p ? { placement: p } : {}), ...(held ? { held } : {}), ...(resend ? { resend } : {}),
    ...(descriptor ? { descriptor } : {}), ...(lobbyId !== undefined ? { lobbyId } : {}), ...(forge ? { forge } : {}), ...(bots ? { bots: [...bots] } : {}),
  };
}

const writeSplitGame = (db: Db, game: number, row: SplitGameRow): void => setMeta(db, `${SPLIT_GAME_META_PREFIX}${game}`, JSON.stringify(row));

/** SA-8b: every split row's game id (the meta keys under `SPLIT_GAME_META_PREFIX`). */
function splitGameIds(db: Db): number[] {
  const rows = db.prepare('SELECT key FROM meta WHERE key >= ? AND key < ?').all(SPLIT_GAME_META_PREFIX, `${SPLIT_GAME_META_PREFIX.slice(0, -1)}/`) as { key: string }[];
  return rows.map((r) => Number(r.key.slice(SPLIT_GAME_META_PREFIX.length))).filter((g) => Number.isSafeInteger(g) && g >= 1);
}
/**
 * The data file's and its backups' mode on POSIX: read and written by the server's own account alone (an unpublished note;
 * SVC-23c; HARD-FLOOD-2). Set on the database file at every open, before SQLite opens it (its `-wal` and `-shm` take the
 * database file's mode, SA-11b), and on every backup at its atomic write, so neither the umask nor a temporary file left by an
 * earlier crash widens it. On Windows a no-op: a mode there sets only the read-only bit; who may read the file is the
 * data directory's ACL (`deploy/README.md`). A server policy.
 */
export const DATA_FILE_MODE = 0o600;

/**
 * The original's field widths in bytes (our Horizon's `RT.Common/Constants.cs`: ACCOUNTNAME_MAXLEN :11,
 * ACCOUNTSTATS_MAXLEN :12, CLANNAME_MAXLEN :13, CLANSTATS_MAXLEN :14, CLANMSG_MAXLEN :15, ANNOUNCEMENT_MAXLEN :26),
 * which the client's builders agree with: the clan name +0x2c:32 of CreateClan, the message +0x26:200 of
 * SendClanMessage, the 256-byte blobs of AccountUpdateStats and UpdateClanStats (research 97 §2.1, §2.2).
 */
export const WIDTHS = {
  accountName: 32,
  clanName: 32,
  clanMessage: 200,
  accountStats: 256,
  clanStats: 256,
  announcement: 1000,
} as const;

/**
 * The ints a ladder post carries: `UpdateLadderStats` (Lobby 0xce) is 0x58 bytes long (`FUN_0064b248`,
 * D:L562069-562089) with the stats from +0x1c (`FUN_002faa80` writes the rating there, D:L198436-198440), so
 * (0x58 - 0x1c) / 4 = 15 -- read as the stats running to the request's end, which no field after them contradicts.
 * [a reading: ONL-32's transcript of a ladder post settles it]
 */
export const LADDER_STATS_COUNT_READING = 15;

/**
 * Names match under ASCII case folding, as our Horizon's simulated lookups do (`GetAccountByName`,
 * DbController.cs:167; `GetClanByName`, :1462). What Sony's servers did with a name differing only in case is
 * unobservable (SVC-03's Unknowns); ONL-32's create of such a name against the original's own servers is gone with
 * them, so this stays the owner's to confirm. [placeholder]
 */
export const NAME_KEY_CASE_FOLD_PLACEHOLDER = true;

/**
 * `stale`: the database was changed by another writer since this store last read or wrote it (a restore, another
 * process): reopen. `busy`: another writer held the database's write lock past the busy timeout. `corrupt`: the database
 * or the document to import is unreadable, of a newer schema, or fails the whole-document check. `full`: an account's
 * loadout table holds `LOADOUT_MISSIONS_MAX` missions and the record is a new one (LOW-5 round 2, research 223 s6: kept
 * apart from a closed store's `state`, which is temporary).
 */
export type StoreErrorCode = 'width' | 'format' | 'taken' | 'not-found' | 'state' | 'corrupt' | 'stale' | 'busy' | 'full';

/** A refused change or an unreadable file. The store's state is unchanged when one is thrown. */
export class StoreError extends Error {
  constructor(readonly code: StoreErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'StoreError';
  }
}

/**
 * NET-DRAIN (OT.R38 / H117, "keep logins"; research 220 §2, schema 2): a login session as the store keeps it -- the
 * ticket's SHA-256 (as a remember token's: never the ticket), its account, its login (`created`), its last use as last
 * written (`lastUsed`, batched by `AccountService`) and its end (`expires`, the login or the last renewal plus
 * SESSION_ABSOLUTE_LIFETIME_MS), all ms. ROLLING-SIGN-IN: `renew`, the SHA-256 of the cookie that renews it (null: none
 * given), and `proved`, when a password or another service's word was last given for it. Not in the document (`ServiceData`) and not in a backup: a restore logs every
 * page out.
 */
export interface SessionRow { hash: string; accountId: number; created: number; lastUsed: number; expires: number; renew: string | null; proved: number }
/** ROLLING-SIGN-IN: what a renewal changes of a session's row. */
export type SessionRoll = Pick<SessionRow, 'expires' | 'renew' | 'proved'>;

/**
 * A remember token (SVC-03, R7 §7 item 5): only its SHA-256, with when it was issued and last presented (ms).
 *
 * SVC-03a (W18.R9, version 4; research 132 §8): a token row is its chain's current token. `chain` names the chain (the
 * SHA-256 of its first token); `chainBorn` is the password login that began it, carried through every rotation (the
 * absolute cap counts from it); `retired` the hashes rotated out of it, oldest first -- hashes only, at most
 * `REMEMBER_RETIRED_MAX`, gone with the chain -- so a rotated-out token presented again is known for what it is. The
 * rules (when a token rotates, the grace, the cap) are the account service's (`accounts.ts`); the store keeps the rows.
 */
export interface RememberToken { hash: string; created: number; lastUsed: number; chain: string; chainBorn: number; retired: string[] }

/**
 * SVC-03a: the rotated-out hashes a chain keeps (`RememberToken.retired`). A chain rotates at most once a
 * `REMEMBER_ROTATE_AFTER_MS_OWNER` (24 h): 90 = 90 days / 24 h holds every hash of the last idle window
 * (`REMEMBER_TOKEN_IDLE_MS_OWNER`), which is also a cookie's Max-Age. A rotation past it lets the oldest go. A server
 * policy, derived from the two figures (the accounts test pins it).
 */
export const REMEMBER_RETIRED_MAX = 90;

/**
 * SVC-07 (research 155 §4.2; research 264 §2.2): a result's high-water mark. `seq` is the results queue's own counter
 * (an unpublished note: ordered by a counter, never the clock), `match` the room's `MatchId`, `round` the round rated or
 * `'end'` for the match's fold, `roundsPlayed` the match's rounds when it was handed over (the fold sits between the last
 * round's predecessor and the last round, research 155 §4.1).
 */
export interface ResultMark {
  seq: number;
  match: { room: number; serial: number; startedAt: number };
  round: number | 'end';
  roundsPlayed: number;
}

/**
 * SVC-07 (research 155 §4.2 "What a line holds"): an account's audit entry for one result -- its mark, the account, what
 * kind of result, when it was applied (ms, for people), and the account's part of the input with what it takes to put the
 * record back (the rating before and after; the counters' before-values and amounts). Written whole into the audit
 * ledger (`results.audit`) and kept as the account's `lastAudit` inside the same change as its mark.
 */
export interface AuditEntry {
  mark: ResultMark;
  account: number;
  kind: 'round' | 'match';
  at: number;
  [field: string]: unknown;
}

/**
 * SVC-07: one account's part of a result's change (`ServiceStore.applyResult`): its record (absent: as stored), mark and
 * entry. SVC-23a: `rated` -- the calculator rated the seat above 0 (a non-ghost on a side) -- sets the account's one-way
 * `ratedOnce`; a change never clears it.
 */
export interface ResultChange { accountId: number; stats?: Uint8Array; mark: ResultMark; audit: AuditEntry; rated?: boolean }

/** SVC-23a: a match's id as the results carry it (`MatchId`: the room, the match's serial in it, its start on the room's clock). */
export interface VoidMatch { room: number; serial: number; startedAt: number }

/**
 * SVC-23a (research 155 §4.2, research 264 §3): a void's record -- the match voided, when (ms), and the void's own audit
 * line whole (`stats/void.ts`'s `VoidLine`: who, why, the evidence, what each account was restored to) -- kept in the
 * document so that the line and the records it restores are one change, and a match is voided once.
 */
export interface VoidRecord { match: VoidMatch; at: number; line: Record<string, unknown> }

/** SVC-23a: one account's part of a void (`ServiceStore.applyVoid`): its record and its rated-once flag after the void. */
export interface VoidChange { accountId: number; stats: Uint8Array; ratedOnce: boolean }

/**
 * SVC-16 (version 5; research 268 §2.5): a friend request waiting for its account's answer -- who asked (`from`, an
 * account other than the one asked) and when (ms, the store's clock). The original's server kept them past a logout: the
 * console asks for its pending ones after its login (GetBuddyInvitations, LobbyExt 0x08, from the usage agreement's
 * `retrieve_usage`; research 156 §1.2). The rules -- who may ask, the caps, the answer -- are the friends service's
 * (`friends.ts`); the store keeps the rows.
 */
export interface FriendRequestRecord { from: number; at: number }

export interface AccountRecord {
  id: number;
  name: string;
  /** The password's argon2id or scrypt hash, a PHC string (R7); never the password. */
  passwordHash: string;
  /** The 256-byte account stats blob (V10), base64. */
  stats: string;
  /** The last ladder post of type 0 (MediusLadderTypePlayer), or null before the first. */
  ladder: number[] | null;
  friends: number[];
  ignored: number[];
  clanId: number | null;
  tokens: RememberToken[];
  created: number;
  /** SVC-16 (version 5): the friend requests waiting for this account's answer, in the order asked (`FriendRequestRecord`). */
  friendRequests: FriendRequestRecord[];
  /**
   * SVC-24 (OT.R36): the ARMORY's records on the account, one per mission (`LoadoutRecord`); absent in a file written
   * before them, read as none. They live and go with the account record.
   */
  loadouts?: LoadoutRecord[];
  /** SVC-07 (version 2): the mark of the last result applied to the account, null before the first (research 155 §4.2). */
  lastResult: ResultMark | null;
  /** SVC-07 (version 2): the audit entry of the result that set `lastResult`, null with it (the ledger's reconciliation). */
  lastAudit: AuditEntry | null;
  /**
   * SVC-23a (version 3; OT.R33 call 5 (b), `LADDER_ENTRY_OWNER`): rated once as a non-ghost -- set by the first result's
   * change that rated the account above 0 (`ResultChange.rated`), never cleared by another; a void clears it only when it
   * takes out the result that set it and no later result rated the account. The board's entry (`ladder.ts` `onLadder`).
   */
  ratedOnce: boolean;
}

/**
 * SVC-24 (OT.R36, the owner: "loadouts saved server side"; web research 167): `CharacterProfile` mode 1's record
 * (`FUN_00275770` D:L122039-122050 into `FUN_002fb610` D:L198800-198905) -- `MpCharSet` as a byte, then the UI
 * indices of the primary, the secondary and the three equipment slots as u16 (`primsel` .. `equip3sel`), and the
 * valid byte that mode 7 clears (D:L122001-122006) -- the shape of the viewer's `ArmoryProfile`.
 */
export interface LoadoutProfile { charSet: number; items: [number, number, number, number, number]; valid: boolean }
export type LoadoutSide = 'seal' | 'terrorist';
/**
 * One mission's entry (0x24 bytes in the original: the two sides' records and the mission's 8-byte name at +0x1c,
 * `FUN_002fb610` D:L198878-198886); the account is the key the original keys by `LOBBY_HOST`, `LOBBY_PORT` and
 * `PLAYERNAMEVAR` (`FUN_002fb470` D:L198753-198799) -- here the account record that holds it.
 */
export interface LoadoutRecord { mission: string; seal: LoadoutProfile | null; terrorist: LoadoutProfile | null }
/** The missions an account's table holds: `FUN_002fb470` and `FUN_002fb610` walk 0x80 entries (D:L198793, D:L198868, D:L198895-198905). */
export const LOADOUT_MISSIONS_MAX = 0x80;
/** The mission's name: 8 bytes, copied by `FUN_00195800(.., 8)` (D:L198874-198876) and compared case-insensitively (`FUN_00198b80`). */
const LOADOUT_MISSION = /^[A-Za-z0-9_]{1,8}$/;
const LOADOUT_SIDES: readonly LoadoutSide[] = ['seal', 'terrorist'];
const isLoadoutProfile = (p: unknown): p is LoadoutProfile => {
  const v = p as Partial<LoadoutProfile> | null;
  return typeof v === 'object' && v !== null && Number.isInteger(v.charSet) && v.charSet! >= 1 && v.charSet! <= 8 && typeof v.valid === 'boolean'
    && Array.isArray(v.items) && v.items.length === 5 && v.items.every((i) => Number.isInteger(i) && i >= 0 && i <= 0xffff);
};

/** MediusClanInvitationsResponseStatus (`RT.Common/Types.cs:258-264`): undecided, accept, decline, revoked. */
export type InvitationStatus = 0 | 1 | 2 | 3;

export interface ClanInvitation {
  id: number;
  targetId: number;
  /** The invitation's text, 200 bytes (V5). */
  message: string;
  status: InvitationStatus;
  responseMessage: string;
  responseTime: number | null;
}

export interface ClanMessage { id: number; text: string }

export interface ClanRecord {
  id: number;
  name: string;
  leaderId: number;
  /** The members, the leader among them while the clan stands. */
  memberIds: number[];
  /** The 256-byte clan stats blob (V6: the icon index in its first three characters), base64. */
  stats: string;
  /** The last ladder post of type 1 (MediusLadderTypeClan), or null before the first. */
  ladder: number[] | null;
  invitations: ClanInvitation[];
  messages: ClanMessage[];
  /** MediusClanStatus ClanDisbanded: the record stays, its members and its name are free. */
  disbanded: boolean;
}

export interface Announcement { id: number; body: string; from: number; to: number | null }

export interface ServiceData {
  v: typeof SERVICE_STORE_VERSION;
  /** The next id of each kind, from 1 as Horizon's simulated counters (DbSimulated.cs:12-15). */
  next: { account: number; clan: number; clanMessage: number; clanInvitation: number; announcement: number };
  accounts: AccountRecord[];
  clans: ClanRecord[];
  announcements: Announcement[];
  /** SVC-23a (version 3): each void's record, in the order made; one a match. */
  voids: VoidRecord[];
}

export interface StoreOptions {
  /** The clock in ms (tests set it). */
  now?: () => number;
  /** Tests only: called inside a change's transaction, after its rows are written and before COMMIT. */
  beforeCommit?: () => void;
  /** SVC-23g, tests only: called by a restore after its commit, before its marker's append to the ledger (a crash's point). */
  afterRestoreCommit?: () => void;
  /**
   * SVC-23g: the operator's log -- a restore whose marker's append failed after its commit says so here (the restore
   * stands; the marker stays owed, `pendingRestores`, and the next open appends it).
   */
  log?: (entry: Record<string, unknown>) => void;
  /**
   * OWNER-QUEUE 25: record the ladder's four-human cutoff (`LADDER_FOUR_FROM_META`) when the meta table has none, and log
   * it. OFF by default, so no opener fixes the cutoff without knowing: only central's server start asks (`main.ts`); the
   * void CLI, the tests' and the e2e helpers' opens record nothing and log nothing. A store with no key reads
   * `LADDER_FOUR_UNRECORDED` (no match counts at four: five on every path).
   */
  recordLadderFourFrom?: boolean;
  /** A restore onto a store that has accounts: said in words, where the kind asks for it (`StoreKind.asks`). */
  replace?: true;
}

/** True when `text` fits a Medius string field of `width` bytes: the builders put the NUL at width - 1
 *  (`FUN_0064f3d8`, D:L564314-564333; research 97 §1.1), so width - 1 bytes of UTF-8, none of them NUL, and not empty. */
export function fitsField(text: string, width: number): boolean {
  return text.length > 0 && !text.includes('\0') && Buffer.byteLength(text, 'utf8') <= width - 1;
}

/** The key a name is unique under (NAME_KEY_CASE_FOLD_PLACEHOLDER). */
export function nameKey(name: string): string {
  return NAME_KEY_CASE_FOLD_PLACEHOLDER ? name.replace(/[A-Z]/g, (c) => c.toLowerCase()) : name;
}

const PASSWORD_HASH = /^\$(?:argon2id|scrypt)\$[!-~]+$/;
const TOKEN_HASH = /^[0-9a-f]{64}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const emptyData = (): ServiceData => ({
  v: SERVICE_STORE_VERSION,
  next: { account: 1, clan: 1, clanMessage: 1, clanInvitation: 1, announcement: 1 },
  accounts: [],
  clans: [],
  announcements: [],
  voids: [],
});

const zeroBlob = (bytes: number): string => Buffer.alloc(bytes).toString('base64');

function blob(bytes: Uint8Array, width: number, what: string): string {
  if (bytes.length !== width) throw new StoreError('width', `${what} is ${bytes.length} bytes, not ${width}`);
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

function field(text: string, width: number, what: string): string {
  if (typeof text !== 'string' || !fitsField(text, width)) throw new StoreError('width', `${what} does not fit ${width} bytes`);
  return text;
}

/** Writes all of `text`: writeSync may write fewer bytes than asked without an error (a nearly full disk). */
function writeAll(fd: number, text: string): void {
  const buf = Buffer.from(text, 'utf8');
  let off = 0;
  while (off < buf.length) {
    const n = writeSync(fd, buf, off, buf.length - off);
    if (n <= 0) throw new Error(`write: ${n} bytes written of ${buf.length - off}`);
    off += n;
  }
}

/**
 * Flushes a directory, so a rename in it survives a power cut (POSIX). Windows cannot open a directory for a flush
 * (EPERM); NTFS journals the rename itself, so the refusal is ignored there and only there.
 */
function syncDir(dir: string): void {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } catch (e) {
    if (!(process.platform === 'win32' && (e as NodeJS.ErrnoException).code === 'EPERM')) throw e;
  } finally {
    closeSync(fd);
  }
}

/**
 * Atomic write: a sibling temporary file, written whole, flushed, renamed over the target, the directory flushed. On POSIX
 * the file is created and narrowed to DATA_FILE_MODE before a byte is written, so the target is owner-only from its first
 * rename (the data file and every backup alike).
 */
function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, 'w', DATA_FILE_MODE);
  try {
    if (process.platform !== 'win32') fchmodSync(fd, DATA_FILE_MODE);
    writeAll(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  syncDir(dirname(path));
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * The records a store has validated and frozen (NET-STORE, research 223 §5): a frozen record cannot change, so its own
 * shape and widths, once checked, hold for as long as it lives; `validateData` checks only its references and its
 * uniqueness against the rest. Module-private: only `freezeRecord` adds to it, after a whole check or a change's check.
 */
const VALIDATED = new WeakSet<object>();
/** A validated record's name key (`nameKey`), kept with it: a frozen record's name never changes. */
const NAME_KEYS = new WeakMap<object, string>();
const keyOf = (r: { name: string }): string => {
  let k = NAME_KEYS.get(r);
  if (k === undefined) {
    k = nameKey(r.name);
    if (VALIDATED.has(r)) NAME_KEYS.set(r, k);
  }
  return k;
};

/** Freezes a validated record deeply and marks it (`VALIDATED`); a record already marked is left as it is. */
function freezeRecord<T extends object>(r: T): T {
  if (VALIDATED.has(r)) return r;
  const walk = (v: unknown): void => {
    if (typeof v !== 'object' || v === null || Object.isFrozen(v)) return;
    for (const x of Object.values(v)) walk(x);
    Object.freeze(v);
  };
  walk(r);
  VALIDATED.add(r);
  return r;
}

/**
 * Makes a validated document the store's mirror: every record not yet frozen (a new or a changed one; the whole document
 * at an open or a restore) frozen and marked, then the tables, the counters and the document itself. From then on a
 * change reaches a record only through a copy (`ServiceStore.draft`, `need`): a write into the mirror throws `TypeError`.
 */
function adoptFrozen(d: ServiceData, own: OwnRows): ServiceData {
  for (const a of d.accounts) freezeRecord(a);
  for (const c of d.clans) freezeRecord(c);
  for (const x of d.announcements) freezeRecord(x);
  for (const v of d.voids) freezeRecord(v);
  own.freeze(d);
  Object.freeze(d.accounts);
  Object.freeze(d.clans);
  Object.freeze(d.announcements);
  Object.freeze(d.voids);
  Object.freeze(d.next);
  return Object.freeze(d);
}

/**
 * Checks a whole document: shape, widths, unique ids and names, and that every reference resolves. Throws 'corrupt'.
 * A record the store already validated and froze (`VALIDATED`) keeps its own shape and widths unchecked -- they cannot
 * have changed -- and is checked only against the rest: its id, its name and its tokens unique, its references resolved.
 * So a change's check costs its changed records' whole checks and a pass of lookups over the others (research 223 §5).
 */
export function validateData(raw: unknown, own: OwnRows): ServiceData {
  const bad = (why: string): never => { throw new StoreError('corrupt', why); };
  const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
  const isId = (v: unknown): v is number => isInt(v) && v > 0;
  const isTime = (v: unknown): v is number => isInt(v) && v >= 0;
  const intList = (v: unknown): v is number[] => Array.isArray(v) && v.every(isId);
  const isBlob = (v: unknown, width: number): boolean =>
    typeof v === 'string' && BASE64.test(v) && Buffer.from(v, 'base64').length === width;
  const isLadder = (v: unknown): boolean =>
    v === null || (Array.isArray(v) && v.length === LADDER_STATS_COUNT_READING && v.every(isInt));
  const fits = (v: unknown, width: number): boolean => typeof v === 'string' && fitsField(v, width);
  const fitsOrEmpty = (v: unknown, width: number): boolean => v === '' || fits(v, width);

  if (typeof raw !== 'object' || raw === null) bad('not an object');
  const d = raw as Partial<ServiceData>;
  if (d.v !== SERVICE_STORE_VERSION) bad(`version ${String(d.v)}`);
  const isMark = (m: unknown): m is ResultMark => {
    const x = m as Partial<ResultMark> | null;
    return typeof x === 'object' && x !== null && isId(x.seq) && typeof x.match === 'object' && x.match !== null
      && isInt(x.match.room) && x.match.room >= 0 && isId(x.match.serial) && Number.isFinite(x.match.startedAt) && x.match.startedAt >= 0
      && (x.round === 'end' || (isInt(x.round) && x.round >= 0)) && isInt(x.roundsPlayed) && x.roundsPlayed >= 0;
  };
  const sameMark = (a: ResultMark, b: ResultMark): boolean => a.seq === b.seq && a.round === b.round && a.roundsPlayed === b.roundsPlayed
    && a.match.room === b.match.room && a.match.serial === b.match.serial && a.match.startedAt === b.match.startedAt;
  const n = d.next;
  if (!n || ![n.account, n.clan, n.clanMessage, n.clanInvitation, n.announcement].every(isId)) bad('counters');
  if (!Array.isArray(d.accounts) || !Array.isArray(d.clans) || !Array.isArray(d.announcements) || !Array.isArray(d.voids)) bad('tables');
  const data = d as ServiceData;

  const accounts = new Map<number, AccountRecord>();
  const names = new Set<string>();
  const tokens = new Set<string>();
  /** SVC-03a (N1): the chain ids, one a chain over every account (`dropRememberChain` finds a chain by its id). */
  const chainIds = new Set<string>();
  for (const a of data.accounts) {
    if (!isId(a?.id) || a.id >= data.next.account || accounts.has(a.id)) bad('account id');
    if (VALIDATED.has(a)) {
      const key = keyOf(a);
      if (names.has(key)) bad(`account ${a.id} name taken`);
      for (const t of a.tokens) {
        for (const h of [t.hash, ...t.retired]) {
          if (tokens.has(h)) bad(`account ${a.id} token`);
          tokens.add(h);
        }
        if (chainIds.has(t.chain)) bad(`account ${a.id} token chain`);
        chainIds.add(t.chain);
      }
      names.add(key);
      accounts.set(a.id, a);
      continue;
    }
    if (!fits(a.name, WIDTHS.accountName)) bad(`account ${a.id} name`);
    if (names.has(nameKey(a.name))) bad(`account ${a.id} name taken`);
    if (typeof a.passwordHash !== 'string' || !PASSWORD_HASH.test(a.passwordHash)) bad(`account ${a.id} hash`);
    if (!isBlob(a.stats, WIDTHS.accountStats)) bad(`account ${a.id} stats`);
    if (!isLadder(a.ladder)) bad(`account ${a.id} ladder`);
    if (!intList(a.friends) || !intList(a.ignored)) bad(`account ${a.id} lists`);
    if (!(a.clanId === null || isId(a.clanId))) bad(`account ${a.id} clan`);
    if (!isTime(a.created) || !Array.isArray(a.tokens)) bad(`account ${a.id}`);
    for (const t of a.tokens) {
      if (!TOKEN_HASH.test(t?.hash ?? '') || tokens.has(t.hash) || !isTime(t.created) || !isTime(t.lastUsed)) bad(`account ${a.id} token`);
      // SVC-03a: its chain -- named by a hash, born no later than the token, its rotated-out hashes bounded and unique
      // over every token of every account, live or rotated out.
      if (typeof t.chain !== 'string' || !TOKEN_HASH.test(t.chain) || !isTime(t.chainBorn) || t.chainBorn > t.created
        || !Array.isArray(t.retired) || t.retired.length > REMEMBER_RETIRED_MAX || chainIds.has(t.chain)) bad(`account ${a.id} token chain`);
      chainIds.add(t.chain);
      tokens.add(t.hash);
      for (const h of t.retired) {
        if (typeof h !== 'string' || !TOKEN_HASH.test(h) || tokens.has(h)) bad(`account ${a.id} token chain`);
        tokens.add(h);
      }
    }
    if (!(a.lastResult === null || isMark(a.lastResult))) bad(`account ${a.id} mark`);
    if (a.lastResult === null ? a.lastAudit !== null
      : !(typeof a.lastAudit === 'object' && a.lastAudit !== null && !Array.isArray(a.lastAudit) && isMark(a.lastAudit.mark)
        && sameMark(a.lastAudit.mark, a.lastResult) && a.lastAudit.account === a.id
        && (a.lastAudit.kind === 'round' || a.lastAudit.kind === 'match') && isTime(a.lastAudit.at))) bad(`account ${a.id} audit entry`);
    if (typeof a.ratedOnce !== 'boolean') bad(`account ${a.id} rated-once flag`);
    // SVC-16: the pending friend requests -- who asked and when, one a pair (their references in the pass below)
    if (!Array.isArray(a.friendRequests) || !a.friendRequests.every((r) => isId(r?.from) && isTime(r.at))
      || new Set(a.friendRequests.map((r) => r.from)).size !== a.friendRequests.length) bad(`account ${a.id} friend requests`);
    if (a.loadouts !== undefined) {
      if (!Array.isArray(a.loadouts) || a.loadouts.length > LOADOUT_MISSIONS_MAX) bad(`account ${a.id} loadouts`);
      const missions = new Set<string>();
      for (const l of a.loadouts) {
        if (typeof l?.mission !== 'string' || !LOADOUT_MISSION.test(l.mission) || missions.has(l.mission.toUpperCase())) bad(`account ${a.id} loadout mission`);
        if (!(l.seal === null || isLoadoutProfile(l.seal)) || !(l.terrorist === null || isLoadoutProfile(l.terrorist))) bad(`account ${a.id} loadout ${l.mission}`);
        missions.add(l.mission.toUpperCase());
      }
    }
    names.add(nameKey(a.name));
    accounts.set(a.id, a);
  }
  for (const a of data.accounts) {
    for (const id of a.friends) if (!accounts.has(id) || id === a.id) bad(`account ${a.id} relation ${id}`);
    for (const id of a.ignored) if (!accounts.has(id) || id === a.id) bad(`account ${a.id} relation ${id}`);
    for (const r of a.friendRequests) if (!accounts.has(r.from) || r.from === a.id) bad(`account ${a.id} friend request ${r.from}`);
    if (VALIDATED.has(a)) continue; // its lists' duplicates are its own shape, checked when it was validated
    if (new Set(a.friends).size !== a.friends.length || new Set(a.ignored).size !== a.ignored.length) bad(`account ${a.id} duplicate`);
  }

  const clans = new Map<number, ClanRecord>();
  const clanNames = new Set<string>();
  const messageIds = new Set<number>();
  const invitationIds = new Set<number>();
  for (const c of data.clans) {
    if (!isId(c?.id) || c.id >= data.next.clan || clans.has(c.id)) bad('clan id');
    const known = VALIDATED.has(c); // its own shape and widths were checked when it was validated; its references here
    if (!known && !fits(c.name, WIDTHS.clanName)) bad(`clan ${c.id} name`);
    if (!known && typeof c.disbanded !== 'boolean') bad(`clan ${c.id} status`);
    if (!c.disbanded) {
      const key = keyOf(c);
      if (clanNames.has(key)) bad(`clan ${c.id} name taken`);
      clanNames.add(key);
    }
    if (!isId(c.leaderId) || !accounts.has(c.leaderId)) bad(`clan ${c.id} leader`);
    if (!known && (!intList(c.memberIds) || new Set(c.memberIds).size !== c.memberIds.length)) bad(`clan ${c.id} members`);
    if (c.disbanded ? c.memberIds.length !== 0 : !c.memberIds.includes(c.leaderId)) bad(`clan ${c.id} leader membership`);
    for (const m of c.memberIds) if (accounts.get(m)?.clanId !== c.id) bad(`clan ${c.id} member ${m}`);
    if (!known && (!isBlob(c.stats, WIDTHS.clanStats) || !isLadder(c.ladder))) bad(`clan ${c.id} stats`);
    if (!known && (!Array.isArray(c.messages) || !Array.isArray(c.invitations))) bad(`clan ${c.id} lists`);
    for (const m of c.messages) {
      if (!isId(m?.id) || m.id >= data.next.clanMessage || messageIds.has(m.id) || (!known && !fits(m.text, WIDTHS.clanMessage))) bad(`clan ${c.id} message`);
      messageIds.add(m.id);
    }
    for (const i of c.invitations) {
      if (!isId(i?.id) || i.id >= data.next.clanInvitation || invitationIds.has(i.id)) bad(`clan ${c.id} invitation id`);
      if (!accounts.has(i.targetId) || (!known && ![0, 1, 2, 3].includes(i.status))) bad(`invitation ${i.id}`);
      if (!known && (!fits(i.message, WIDTHS.clanMessage) || !fitsOrEmpty(i.responseMessage, WIDTHS.clanMessage))) bad(`invitation ${i.id} text`);
      if (!known && !(i.responseTime === null || isTime(i.responseTime))) bad(`invitation ${i.id} time`);
      invitationIds.add(i.id);
    }
    clans.set(c.id, c);
  }
  for (const a of data.accounts) {
    if (a.clanId !== null && !clans.get(a.clanId)?.memberIds.includes(a.id)) bad(`account ${a.id} clan ${a.clanId}`);
  }

  const wrong = own.wrong(data, accounts);
  if (wrong !== null) bad(wrong);
  const notes = new Set<number>();
  for (const x of data.announcements) {
    if (!isId(x?.id) || x.id >= data.next.announcement || notes.has(x.id)) bad('announcement id');
    if (!VALIDATED.has(x) && (!fits(x.body, WIDTHS.announcement) || !isTime(x.from) || !(x.to === null || isTime(x.to)))) bad(`announcement ${x.id}`);
    notes.add(x.id);
  }

  // SVC-23a: each void's record -- the match's id of a mark's shape, when, the line an object -- one a match.
  const voided = new Set<string>();
  for (const v of data.voids) {
    const m = v?.match;
    if (typeof m !== 'object' || m === null || !isInt(m.room) || m.room < 0 || !isId(m.serial) || !Number.isFinite(m.startedAt) || m.startedAt < 0) bad('void match');
    if (!isTime(v.at) || typeof v.line !== 'object' || v.line === null || Array.isArray(v.line)) bad('void record');
    const k = voidKey(m);
    if (voided.has(k)) bad(`void ${k} twice`);
    voided.add(k);
  }
  return data;
}

/** SVC-23a: a match's key among the voids (the room, the serial, the start). */
export const voidKey = (m: VoidMatch): string => `${m.room}:${m.serial}:${m.startedAt}`;

/**
 * SVC-23a (research 264 §3): the accounts the audit ledger beside the store (`RESULTS_AUDIT_FILE` in `dir`) shows rated
 * above 0 by a round -- a round's entry whose calculator result is above 0 (`rating.result`), the only change that sets the
 * rated-once flag. The version 3 migration's read: every rating the server ever applied is a line there (SVC-07's queue
 * is the only rater: SVC-13a's arithmetic had no caller before it), a line a crash cut being the account's last entry,
 * which the caller reads too. An unreadable line is skipped; no ledger, no account. `upTo` (a backup's restore): a line
 * counts only when its mark's counter is at or below its account's in the map (the account's restored `lastResult`), so
 * a rating the ledger holds from after the backup flags no record that predates it; an account absent from it, none.
 */
export function ratedInLedger(dir: string | null, upTo?: ReadonlyMap<number, number>): Set<number> {
  const rated = new Set<number>();
  if (dir === null) return rated;
  for (const line of ledgerLinesIn(dir)) {
    if (line.trim() === '') continue;
    try {
      const e = JSON.parse(line) as Record<string, unknown>;
      if (!ratesAbove0(e) || typeof e.account !== 'number') continue;
      if (upTo !== undefined) {
        const cap = upTo.get(e.account);
        const seq = (e.mark as { seq?: unknown }).seq;
        if (cap === undefined || typeof seq !== 'number' || seq > cap) continue;
      }
      rated.add(e.account);
    } catch { /* a line no entry: skipped */ }
  }
  return rated;
}

/**
 * SA-11c: the audit ledger's lines beside a store in `dir` -- the store's own (`results_lines`, schema 7; a committed
 * table only: inside an open that is migrating, none yet), then a file an older build left (`RESULTS_AUDIT_FILE`), so a
 * reader sees every line wherever it lives.
 */
export function ledgerLinesIn(dir: string): string[] {
  return resultsLinesIn(dir, RESULTS_AUDIT_FILE);
}

/**
 * SA-11c: a reading connection to a store's file -- no pragma but the lock wait, so a read beside an open that is
 * migrating the file (a version 2 store's flags from the ledger) changes nothing of it.
 */
function peek(dbFile: string): Db {
  // SA-11c's review L1: read only -- a reader that is the last connection must not checkpoint the -wal into the file (a
  // crash's commits are folded by the store's own next open, never by an export or a CLI's read)
  const db = new (sqlite().DatabaseSync)(dbFile, { readOnly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${CHANGE_BUSY_MS}`);
  } catch (e) {
    db.close();
    throw mapSqlite(e, 'corrupt');
  }
  return db;
}

/** SA-11c: whether the store in `dir` has the results' table (schema 7) -- false with no store, or an older one. */
function hasResultsTable(db: Db): boolean {
  return db.prepare("SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = 'results_lines'").get() !== undefined;
}

/**
 * SA-11c: a results file's lines beside a store in `dir` (`RESULTS_LINE_FILES`) -- the store's own (`results_lines`, schema
 * 7; committed lines only) when it has the table, else the file an older build left (an older store not opened since, or
 * one opening now, its import not yet committed), so a reader that names only the directory (the void's and the flags'
 * CLIs, an older backup's restore) sees every line once. The review's finding 1: never both -- a file left beside a schema
 * 7 store (a crash between the import's commit and its move, a rename refused) was imported already, and the next open
 * moves it aside (`moveLeftoverFiles`). Each non-empty line, a torn last one included.
 */
export function resultsLinesIn(dir: string, file: ResultsLineFile): string[] {
  const dbFile = join(dir, SERVICE_DB_FILE);
  if (existsSync(dbFile)) {
    const db = peek(dbFile);
    try {
      if (hasResultsTable(db)) return (db.prepare('SELECT line FROM results_lines WHERE file = ? ORDER BY id').all(file) as { line: string }[]).map((r) => r.line);
    } catch (e) {
      throw mapSqlite(e, 'corrupt');
    } finally {
      db.close();
    }
  }
  const out: string[] = [];
  const path = join(dir, file);
  if (existsSync(path) && statSync(path).isFile()) for (const l of readFileSync(path, 'utf8').split('\n')) if (l.length > 0) out.push(l);
  return out;
}

/**
 * SA-11c P3 (`ledger export`): each line of a results file beside a store in `dir`, in order, handed to `each` one at a
 * time -- never the whole file in memory (a ledger can pass V8's string limit, near 512 MB): the store's rows read with a
 * cursor when it has the table, else the file an older build left read a chunk at a time (as `resultsLinesIn`: never
 * both). A reading connection only: nothing written, so it may run beside the live server. Answers where the lines were.
 */
export function forEachResultsLineIn(dir: string, file: ResultsLineFile, each: (line: string) => void): 'store' | 'file' | 'none' {
  const dbFile = join(dir, SERVICE_DB_FILE);
  const fromStore = (): boolean => {
    if (!existsSync(dbFile)) return false;
    const db = peek(dbFile);
    try {
      if (!hasResultsTable(db)) return false;
      for (const r of db.prepare('SELECT line FROM results_lines WHERE file = ? ORDER BY id').iterate(file) as Iterable<{ line: string }>) each(r.line);
      return true;
    } catch (e) {
      throw mapSqlite(e, 'corrupt');
    } finally {
      db.close();
    }
  };
  if (fromStore()) return 'store';
  const path = join(dir, file);
  if (existsSync(path) && statSync(path).isFile()) {
    forEachLineOfFile(path, each);
    return 'file';
  }
  // the review's L2: no table, then no file -- an open migrating meanwhile may have committed the table and moved the
  // file between the two looks: the table looked for once more
  return fromStore() ? 'store' : 'none';
}

/** SA-11c: a file's non-empty lines, read a chunk at a time (`RESULTS_IMPORT_CHUNK_BYTES`), a torn last line included. */
function forEachLineOfFile(path: string, each: (line: string) => void): void {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(RESULTS_IMPORT_CHUNK_BYTES);
    const decoder = new StringDecoder('utf8');
    let rest = '';
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      const parts = (rest + decoder.write(buf.subarray(0, n))).split('\n');
      rest = parts.pop()!;
      for (const line of parts) if (line.length > 0) each(line);
    }
    rest += decoder.end();
    if (rest.length > 0) each(rest);                                     // a torn last line, kept as it was
  } finally {
    closeSync(fd);
  }
}

/**
 * SA-11c: lines appended to a results file's beside a store in `dir`, in one transaction -- the store's table when it has
 * one (schema 7), else the file an older build reads (`appendLinesSynced`). For a writer that names only the directory
 * (the void's line, `stats/void.ts`); the results worker writes through its store (`ServiceStore.changeResults`).
 */
export function appendResultsLinesIn(dir: string, file: ResultsLineFile, lines: readonly string[]): void {
  if (lines.length === 0) return;
  const dbFile = join(dir, SERVICE_DB_FILE);
  if (existsSync(dbFile)) {
    const db = connect(dbFile, CHANGE_BUSY_MS);
    try {
      if (hasResultsTable(db)) {
        transaction(db, () => insertResultsLines(db, file, lines));
        return;
      }
    } catch (e) {
      throw mapSqlite(e, 'format');
    } finally {
      db.close();
    }
  }
  appendLinesSynced(join(dir, file), lines);
}

/**
 * SA-11c: whether `dir` holds an audit ledger -- a line in the store's table when it has one, else a ledger file an
 * older build left (as `resultsLinesIn`: never the file beside a schema 7 store).
 */
function ledgerHeldIn(dir: string): boolean {
  const dbFile = join(dir, SERVICE_DB_FILE);
  if (existsSync(dbFile)) {
    const db = peek(dbFile);
    try {
      if (hasResultsTable(db)) return db.prepare('SELECT 1 AS one FROM results_lines WHERE file = ? LIMIT 1').get(RESULTS_AUDIT_FILE) !== undefined;
    } catch (e) {
      throw mapSqlite(e, 'corrupt');
    } finally {
      db.close();
    }
  }
  return existsSync(join(dir, RESULTS_AUDIT_FILE));
}

/** A backup body's accounts' `lastResult` counters (version 2's; a version 1 body has none): `ratedInLedger`'s `upTo`. */
function restoredMarks(body: string): Map<number, number> {
  const marks = new Map<number, number>();
  let d: { accounts?: unknown } | null = null;
  try { d = JSON.parse(body) as { accounts?: unknown } | null; } catch { return marks; }   // parseData refuses it below
  if (typeof d !== 'object' || d === null || !Array.isArray(d.accounts)) return marks;
  for (const a of d.accounts as { id?: unknown; lastResult?: { seq?: unknown } | null }[]) {
    if (typeof a !== 'object' || a === null) continue;
    const id: unknown = a.id;
    const seq: unknown = a.lastResult?.seq;
    if (typeof id === 'number' && typeof seq === 'number') marks.set(id, seq);
  }
  return marks;
}

/** Whether an audit entry is a round's that rated its account above 0 (the calculator's result, research 264 §2.6). */
const ratesAbove0 = (e: unknown): boolean => {
  const x = e as { kind?: unknown; mark?: unknown; rating?: { result?: unknown } } | null;
  return typeof x === 'object' && x !== null && x.kind === 'round' && typeof x.mark === 'object' && typeof x.rating?.result === 'number' && x.rating.result > 0;
};

/**
 * SVC-07: a version 1 document (a legacy `services.json`, a backup) as version 2 -- each account `lastResult: null` and
 * no audit entry (research 155 §4.2). SVC-23a: a version 2 document (or a version 1 one, so migrated) as version 3 -- each
 * account's `ratedOnce` true when `rated` holds its id (`ratedInLedger`, the ledger beside the store; none without one) or
 * its last audit entry rated it above 0, and no void. SVC-03a: a version 3 document (or an older one, so migrated) as
 * version 4 -- each remember token the first of its own chain: `chain` its hash, `chainBorn` its `created`, `retired`
 * empty. SVC-16: a version 4 document (or an older one, so migrated) as version 5 -- every account `friendRequests: []`.
 * Any other value as it was (`validateData` then refuses another version). The migrations of the document; the
 * database's are schemas 3, 4, 5 and 6 (the hosted steps).
 */
export function migrateDocument(raw: unknown, rated: ReadonlySet<number> = new Set()): unknown {
  let d = raw as { v?: unknown; accounts?: unknown; voids?: unknown } | null;
  if (typeof d !== 'object' || d === null || !Array.isArray(d.accounts)) return raw;
  if (d.v === 1) d = { ...d, v: 2, accounts: (d.accounts as unknown[]).map((a: unknown) => (typeof a === 'object' && a !== null ? { ...a, lastResult: null, lastAudit: null } : a)) };
  if (d.v === 2) {
    const flag = (a: { id?: unknown; lastAudit?: unknown }): boolean => (typeof a.id === 'number' && rated.has(a.id)) || ratesAbove0(a.lastAudit);
    d = {
      ...d, v: 3, voids: [],
      accounts: (d.accounts as unknown[]).map((a: unknown) => (typeof a === 'object' && a !== null ? { ...a, ratedOnce: flag(a as { id?: unknown }) } : a)),
    };
  }
  const object = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
  if (d.v === 3) {
    const chained = (t: unknown): unknown => (object(t) ? { ...t, chain: t.hash, chainBorn: t.created, retired: [] } : t);
    d = {
      ...d, v: 4,
      accounts: (d.accounts as unknown[]).map((a: unknown) => (object(a) && Array.isArray(a.tokens) ? { ...a, tokens: a.tokens.map(chained) } : a)),
    };
  }
  if (d.v !== 4) return d;
  return { ...d, v: 5, accounts: (d.accounts as unknown[]).map((a: unknown) => (object(a) ? { ...a, friendRequests: [] } : a)) };
}

/** SVC-03a: the tokens as a version 1 to 3 store held them -- each its hash and its two times, no chain. */
const unchained = (tokens: readonly RememberToken[]): unknown[] => tokens.map(({ hash, created, lastUsed }) => ({ hash, created, lastUsed }));

/** A version 5 document as the version 1 store held it (the migration's backup, `MIGRATION_BACKUP_FILE`). */
function toVersion1(d: ServiceData): unknown {
  const { voids: _voids, ...rest } = d;
  return {
    ...rest, v: 1,
    accounts: d.accounts.map(({ lastResult: _mark, lastAudit: _audit, ratedOnce: _rated, friendRequests: _asked, ...a }) => ({ ...a, tokens: unchained(a.tokens) })),
  };
}

/** SVC-23a: a version 5 document as the version 2 store held it (the migration's backup, `MIGRATION_BACKUP_V2_FILE`). */
function toVersion2(d: ServiceData): unknown {
  const { voids: _voids, ...rest } = d;
  return { ...rest, v: 2, accounts: d.accounts.map(({ ratedOnce: _rated, friendRequests: _asked, ...a }) => ({ ...a, tokens: unchained(a.tokens) })) };
}

/** SVC-03a: a version 5 document as the version 3 store held it (the migration's backup, `MIGRATION_BACKUP_V3_FILE`). */
function toVersion3(d: ServiceData): unknown {
  return { ...d, v: 3, accounts: d.accounts.map(({ friendRequests: _asked, ...a }) => ({ ...a, tokens: unchained(a.tokens) })) };
}

/** SVC-16: a version 5 document as the version 4 store held it (the migration's backup, `MIGRATION_BACKUP_V4_FILE`). */
function toVersion4(d: ServiceData): unknown {
  return { ...d, v: 4, accounts: d.accounts.map(({ friendRequests: _asked, ...a }) => a) };
}

function parseData(text: string, own: OwnRows, rated: ReadonlySet<number> = new Set()): ServiceData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StoreError('corrupt', 'not JSON');
  }
  return validateData(migrateDocument(raw, rated), own);
}

const serialise = (data: unknown): string => `${JSON.stringify(data)}\n`;

/** A backup in research 131 §5's format: a line naming the format, the document's version, the body's SHA-256 and the kind of server (`StoreKind`), then the body. */
function writeBackup(path: string, v: number, data: unknown, kind: StoreKind): string {
  const body = serialise(data);
  const digest = sha256(body);
  writeAtomic(path, `${JSON.stringify({ format: kind.format, v, sha256: digest, server: kind.server })}\n${body}`);
  return digest;
}

// --- the database (OT.R37) ---

export type Db = DatabaseSync;

/** Loads `node:sqlite` at the first open (unflagged from Node 22.13 and 23.4), so an older Node fails with a clear line. */
function sqlite(): typeof import('node:sqlite') {
  let mod: typeof import('node:sqlite') | undefined;
  try {
    mod = process.getBuiltinModule?.('node:sqlite');
  } catch {
    mod = undefined;
  }
  if (!mod?.DatabaseSync) throw new Error('Node >= 22.13 needed (node:sqlite)');
  return mod;
}

/** The schema, version 1 (research 220 §2). Every table STRICT; widths are the code's, the CHECKs only a backstop. */
const SCHEMA_V1 = `
CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied INTEGER NOT NULL) STRICT;
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE counters (kind TEXT PRIMARY KEY CHECK (kind IN ('account','clan','clanMessage','clanInvitation','announcement')),
  next INTEGER NOT NULL CHECK (next >= 1)) STRICT;
CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL CHECK (length(CAST(name AS BLOB)) BETWEEN 1 AND 31),
  name_key TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, stats BLOB NOT NULL CHECK (length(stats) = 256),
  ladder TEXT, created INTEGER NOT NULL) STRICT;
CREATE TABLE account_lists (account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('friend','ignored')), pos INTEGER NOT NULL,
  other_id INTEGER NOT NULL REFERENCES accounts(id), PRIMARY KEY (account_id, kind, other_id)) STRICT;
CREATE TABLE remember_tokens (hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, created INTEGER NOT NULL, last_used INTEGER NOT NULL) STRICT;
CREATE TABLE clans (id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL,
  leader_id INTEGER NOT NULL REFERENCES accounts(id), stats BLOB NOT NULL CHECK (length(stats) = 256),
  ladder TEXT, disbanded INTEGER NOT NULL CHECK (disbanded IN (0,1))) STRICT;
CREATE UNIQUE INDEX clans_live_name ON clans(name_key) WHERE disbanded = 0;
CREATE TABLE clan_members (clan_id INTEGER NOT NULL REFERENCES clans(id), account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id),
  pos INTEGER NOT NULL, PRIMARY KEY (clan_id, account_id)) STRICT;
CREATE TABLE clan_invitations (id INTEGER PRIMARY KEY, clan_id INTEGER NOT NULL REFERENCES clans(id),
  target_id INTEGER NOT NULL REFERENCES accounts(id), message TEXT NOT NULL, status INTEGER NOT NULL CHECK (status IN (0,1,2,3)),
  response_message TEXT NOT NULL, response_time INTEGER) STRICT;
CREATE UNIQUE INDEX invitations_one_open ON clan_invitations(clan_id, target_id) WHERE status = 0;
CREATE TABLE clan_messages (id INTEGER PRIMARY KEY, clan_id INTEGER NOT NULL REFERENCES clans(id), text TEXT NOT NULL) STRICT;
CREATE TABLE announcements (id INTEGER PRIMARY KEY, body TEXT NOT NULL, "from" INTEGER NOT NULL, "to" INTEGER) STRICT;
-- SVC-24 / ONL-17's ARMORY records (OT.R36, research 167 §2): a row per account, mission and side, the mission's
-- place in the account's table (pos) on both; a side without a record has its profile columns NULL, all together
CREATE TABLE loadouts (account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, pos INTEGER NOT NULL CHECK (pos BETWEEN 0 AND 127),
  mission TEXT NOT NULL COLLATE NOCASE CHECK (length(mission) BETWEEN 1 AND 8 AND mission NOT GLOB '*[^A-Za-z0-9_]*'),
  side TEXT NOT NULL CHECK (side IN ('seal','terrorist')),
  char_set INTEGER CHECK (char_set BETWEEN 1 AND 8), item0 INTEGER CHECK (item0 BETWEEN 0 AND 65535),
  item1 INTEGER CHECK (item1 BETWEEN 0 AND 65535), item2 INTEGER CHECK (item2 BETWEEN 0 AND 65535),
  item3 INTEGER CHECK (item3 BETWEEN 0 AND 65535), item4 INTEGER CHECK (item4 BETWEEN 0 AND 65535), valid INTEGER CHECK (valid IN (0,1)),
  CHECK ((char_set IS NULL) = (item0 IS NULL) AND (char_set IS NULL) = (item1 IS NULL) AND (char_set IS NULL) = (item2 IS NULL)
    AND (char_set IS NULL) = (item3 IS NULL) AND (char_set IS NULL) = (item4 IS NULL) AND (char_set IS NULL) = (valid IS NULL)),
  PRIMARY KEY (account_id, mission, side)) STRICT;
`;

/**
 * Version 2 (NET-DRAIN, OT.R38 / H117; research 220 §2): the login sessions (`SessionRow`), one an account (the service
 * keeps one session an account), going with their account; `expires` indexed for the start's and the sweep's deletes.
 */
const SCHEMA_V2 = `
CREATE TABLE sessions (hash TEXT PRIMARY KEY CHECK (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'),
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE, created INTEGER NOT NULL,
  last_used INTEGER NOT NULL, expires INTEGER NOT NULL, CHECK (last_used >= created AND expires > created)) STRICT;
CREATE INDEX sessions_expires ON sessions(expires);
`;

/**
 * Version 3 (SVC-07, the document's version 2; research 155 §4.2, §4.4): each account's high-water mark and last audit
 * entry, as JSON (`ResultMark`, `AuditEntry`; the code validates their shape, the CHECKs only that they are JSON). The rows
 * a version 1 store wrote read NULL in both: no result applied, no entry -- the migration of research 155 §4.2.
 */
const SCHEMA_V3 = `
ALTER TABLE accounts ADD COLUMN last_result TEXT CHECK (last_result IS NULL OR json_valid(last_result));
ALTER TABLE accounts ADD COLUMN last_audit TEXT CHECK (last_audit IS NULL OR json_valid(last_audit));
`;

/**
 * Version 4 (SVC-23a, the document's version 3; research 264 §3): each account's rated-once flag (0 in every row an
 * older store wrote; the open sets it from the ledger, `ratedInLedger`, in the same transaction) and the voids, one a
 * match (its key `voidKey`), the void's line as JSON.
 */
const SCHEMA_V4 = `
ALTER TABLE accounts ADD COLUMN rated_once INTEGER NOT NULL DEFAULT 0 CHECK (rated_once IN (0,1));
CREATE TABLE voids (match TEXT PRIMARY KEY, room INTEGER NOT NULL, serial INTEGER NOT NULL, started_at REAL NOT NULL,
  at INTEGER NOT NULL, line TEXT NOT NULL CHECK (json_valid(line))) STRICT;
`;

/**
 * Version 5 (SVC-03a, the document's version 4, W18.R9; research 132 §8): each remember token's chain, its birth and its
 * rotated-out hashes as a JSON list (`RememberToken`; the code validates them, the CHECK only that the list is JSON). A
 * row an older store wrote becomes the first of its own chain in the same step: `chain` its hash, `chain_born` its
 * `created`, nothing rotated out.
 */
const SCHEMA_V5 = `
ALTER TABLE remember_tokens ADD COLUMN chain TEXT NOT NULL DEFAULT '';
ALTER TABLE remember_tokens ADD COLUMN chain_born INTEGER NOT NULL DEFAULT 0;
ALTER TABLE remember_tokens ADD COLUMN retired TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(retired));
UPDATE remember_tokens SET chain = hash, chain_born = created;
`;

/**
 * Version 6 (SVC-16, the document's version 5, W18.R5; research 268 §2.5): the pending friend requests, a row per
 * request -- the account asked, its place in the order asked (pos), who asked and when -- going with the account asked;
 * one a pair, never from the account itself. An older store had none: the table starts empty.
 */
const SCHEMA_V6 = `
CREATE TABLE friend_requests (account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, pos INTEGER NOT NULL,
  from_id INTEGER NOT NULL REFERENCES accounts(id), at INTEGER NOT NULL, CHECK (from_id <> account_id),
  PRIMARY KEY (account_id, from_id)) STRICT;
`;

/**
 * Version 7 (SA-11c RESULTS-IN-THE-STORE): the results' lines, one a row -- which file (`RESULTS_LINE_FILES`) and the
 * line's text as the file held it -- in the file's order (`id`); no JSON check, so a line the file held unreadable is
 * kept as it was. The document is unchanged.
 */
const SCHEMA_V7 = `
CREATE TABLE results_lines (id INTEGER PRIMARY KEY AUTOINCREMENT,
  file TEXT NOT NULL CHECK (file IN ('results.journal','results.audit','results.dead','results.flags','results.hosts')),
  line TEXT NOT NULL) STRICT;
CREATE INDEX results_lines_file ON results_lines (file, id);
`;


/**
 * MS-5 (the review's F2): the account's kill events by weapon and the match's `counted` (`accountWeaponKills`; one
 * parameter, the account id). It starts from the account's `match_players` rows (`match_players_account`) and joins each
 * match's events by its key's `match_id` with the account's seat as the actor (a seat is the account id as text), so it
 * never scans `match_events`, which has no index on `actor`. Its HAVING and ORDER BY name the sums and the result's
 * columns by position, never by alias: `kills` and `team_kills` are also `match_players` columns. Exported for its
 * query plan's test. Ended matches only: a match is history once it has ended (MS.R7); an open one is whereabouts and
 * is never served (a poller watching a player's weapon kills tick up would learn they are playing now).
 */
export const ACCOUNT_WEAPON_KILLS_SQL = `SELECT coalesce(e.weapon, '') AS weapon, m.counted AS counted,
      sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor) AS kills,
      sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor AND e.part = 'head') AS head_shots,
      sum(e.how IS 'teamkill') AS team_kills
      FROM match_players p JOIN match_events e ON e.match_id = p.match_id AND e.actor = p.seat JOIN matches m ON m.id = p.match_id AND m.ended IS NOT NULL
      WHERE p.account = ? AND e.kind = 'kill'
      GROUP BY 1, 2 HAVING sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor) > 0 OR sum(e.how IS 'teamkill') > 0
      ORDER BY 3 DESC, 1, 2 DESC`;

/**
 * LCM-LB (the leaderboards' polish pass; product track, an adaptation: `stats/boards.ts`'s weapon filter): each account's
 * kills by weapon over the counted ended matches (`counted` 1, `ended` set, MS.R7) whose end (`ended_at`, else
 * `started_at`: `BOARD_MATCH_PERIOD_ADAPTATION`) is at or after `?1`, by `ACCOUNT_WEAPON_KILLS_SQL`'s rules -- `kills` not
 * team kills nor on itself, `head_shots` those whose part is `head` -- with each group's first match start (`first_at`,
 * the board's `weaponSince`). A weapon is its kill events' recorded name (the room's `weaponName`: the disc's
 * `DisplayName`); an event without one is not listed. From the matches through each one's seats with an account, and
 * each match's events by their key's `match_id`: never a scan of `match_events`, which has no index on `actor`. CRT (the
 * v0.4.19 release re-review of central's slice; product track): the events first, each kill's seat then found by
 * `match_players`' own key `(match_id, seat)` -- before, every seat of a match read all of that match's events (the
 * seats times the events: 1,000 matches of 20 seats and 150 kills read in some 0.3 s on a desktop, 0.1 s this way -- the
 * fold's bench and its review's, 286/107 and 320/126 ms; the release re-review measured 0.6/0.19 s on its own rows). The
 * rows are the same (`test/statsApi.test.ts`). The CROSS JOINs fix that order
 * (SQLite's planner otherwise may start from `match_events` on a store without statistics). Positions in GROUP BY and
 * HAVING, as `ACCOUNT_WEAPON_KILLS_SQL`'s (`kills` is also a `match_players` column). Still every period's matches at
 * each rebuild: per-match sums kept at a match's close, or the read off the thread, are LATER 879.
 */
export const BOARD_WEAPON_KILLS_SQL = `SELECT p.account AS account, e.weapon AS weapon,
      sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor) AS kills,
      sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor AND e.part = 'head') AS head_shots,
      min(m.started_at) AS first_at
      FROM matches m CROSS JOIN match_events e CROSS JOIN match_players p
      WHERE e.match_id = m.id AND p.match_id = e.match_id AND p.seat = e.actor AND p.account IS NOT NULL AND m.ended IS NOT NULL AND m.counted = 1 AND coalesce(m.ended_at, m.started_at) >= ?1 AND e.kind = 'kill'
      AND e.weapon IS NOT NULL AND e.weapon <> ''
      GROUP BY 1, 2 HAVING sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor) > 0`;

/**
 * LATER 879: `BOARD_WEAPON_KILLS_SQL` over one range of the matches' close numbers (`MATCH_CLOSE_SEQ_ADAPTATION`; past `?1`
 * to `?2`, a seek on `matches_closed_seq`), every period's. No HAVING: a group with no counted kill in this range still
 * gives its `first_at` to the merge (`stats/boards.ts` `WeaponScanRun`), which drops the groups with none in all.
 */
export const BOARD_WEAPON_KILLS_RANGE_SQL = `SELECT p.account AS account, e.weapon AS weapon,
      sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor) AS kills,
      sum(e.how IS NOT 'teamkill' AND e.target IS NOT e.actor AND e.part = 'head') AS head_shots,
      min(m.started_at) AS first_at
      FROM matches m CROSS JOIN match_events e CROSS JOIN match_players p
      WHERE m.closed_seq > ?1 AND m.closed_seq <= ?2 AND e.match_id = m.id AND p.match_id = e.match_id AND p.seat = e.actor AND p.account IS NOT NULL AND m.ended IS NOT NULL AND m.counted = 1 AND e.kind = 'kill'
      AND e.weapon IS NOT NULL AND e.weapon <> ''
      GROUP BY 1, 2`;

/**
 * CRT (the release re-review): the leaderboard's `weaponSince` -- the start of the first counted ended match with a kill a
 * weapon board counts (an account's seat, a recorded weapon name, not a team kill nor on itself) -- walked oldest first on
 * `matches_started` and stopped at the first, each match's events by their key: one `min()`, where the boards read a
 * second whole all-time weapon table for it. It differs from that table's least `first_at` only where a group's earlier
 * row is a team kill or a kill on itself (the table's `min(started_at)` counts every row of a group that has a counted
 * kill); the board's "since" is the first kill a board counts.
 */
export const BOARD_WEAPON_SINCE_SQL = `SELECT m.started_at AS first_at FROM matches m
      WHERE m.ended IS NOT NULL AND m.counted = 1 AND EXISTS (SELECT 1 FROM match_events e CROSS JOIN match_players p
        WHERE e.match_id = m.id AND e.kind = 'kill' AND e.weapon IS NOT NULL AND e.weapon <> '' AND e.how IS NOT 'teamkill'
        AND e.target IS NOT e.actor AND p.match_id = e.match_id AND p.seat = e.actor AND p.account IS NOT NULL)
      ORDER BY m.started_at LIMIT 1`;

/**
 * The match pages' readers (MS-5; the batch review's F3), newest first (`started_at`, then `id`, descending): one statement
 * without a cursor and one with it, chosen by whether a cursor was given -- the cursor's form `started_at <= ?` (with the
 * tie rule `started_at < ? OR id < ?`) seeks `matches_started` to the cursor, where `?1 IS NULL OR ...` walked the index
 * from the newest row (page N read ~N x limit rows). The pages served are the same; `statsApi.test.ts` holds the plans.
 * Ended matches only (MS.R7). LCM-17: the listed pages (`MATCHES_PAGE_SQL`, `ACCOUNT_MATCHES_PAGE_SQL` and their cursor
 * forms) hold what the match route serves; the boards' scan (`MATCHES_ENDED_SQL`) reads every ended match. LATER 1796
 * (`stats/matchRecords.ts` `MATCH_PRIVATE_SHOWN_ADAPTATION`, the owner, 2026-11-29): the route serves every ended match, a
 * password game's and one of unknown privacy too, so the listed pages are every ended match as the boards' scan is --
 * LCM-17's `MATCH_PRIVACY_KNOWN_SQL` filter is withdrawn (it existed only to keep private games out).
 */
const MATCHES_ENDED_COLUMNS = `SELECT m.*, (SELECT count(*) FROM match_players p WHERE p.match_id = m.id) AS players FROM matches m WHERE m.ended IS NOT NULL`;
const MATCHES_PAGE_COLUMNS = MATCHES_ENDED_COLUMNS;
export const MATCHES_PAGE_SQL = `${MATCHES_PAGE_COLUMNS} ORDER BY m.started_at DESC, m.id DESC LIMIT ?1`;
export const MATCHES_PAGE_BEFORE_SQL = `${MATCHES_PAGE_COLUMNS} AND m.started_at <= ?1 AND (m.started_at < ?1 OR m.id < ?2)
  ORDER BY m.started_at DESC, m.id DESC LIMIT ?3`;
/** LCM-17: every ended match, whatever its privacy -- the boards' scan (`stats/boards.ts` `boardMatchesOf`), never a list. */
export const MATCHES_ENDED_SQL = `${MATCHES_ENDED_COLUMNS} ORDER BY m.started_at DESC, m.id DESC LIMIT ?1`;
export const MATCHES_ENDED_BEFORE_SQL = `${MATCHES_ENDED_COLUMNS} AND m.started_at <= ?1 AND (m.started_at < ?1 OR m.id < ?2)
  ORDER BY m.started_at DESC, m.id DESC LIMIT ?3`;
/**
 * LCM-18a (the LCM batch review, central-data; product track, an adaptation): a match's close number, `matches.closed_seq`
 * (schema 10) -- the store's counter, one more than the greatest number given, written in the close's own transaction
 * (`MatchRowsTx.settle`) and never again; never a clock. The history channel orders and resumes on it, so a host whose
 * clock runs ahead (its `ended_at` is the host's `room.now()`) can no longer hide the matches other hosts close meanwhile.
 * A schema 9 store's ended rows are numbered once at the migration, in (`ended_at`, `id`) order.
 */
export const MATCH_CLOSE_SEQ_ADAPTATION = 'matches.closed_seq: max + 1 in the close\'s transaction, never a clock; schema 9\'s ended rows numbered once by (ended_at, id)' as const;
/**
 * LCM-18a (an adaptation): central's clock when it took a match's open, `matches.opened_at` (schema 10; `MatchRecords`'
 * `now`), the LIVE bound's start (`statsApiHttp.ts` `publicMatchOf`); NULL for a lost open and a row written before it.
 */
export const MATCH_OPENED_AT_ADAPTATION = 'matches.opened_at: central\'s clock when it took the open; NULL for a lost open and an older row' as const;
/**
 * LCM-7 (the match history channel; product track, an adaptation): the matches it posts. LCM-18a: only a match whose
 * open came (`map` set) -- a lost open's seats were never named, and the channel would post it half-empty ("Unknown
 * map", blank names); the match route still serves it (MS.R7). LATER 1796 (`MATCH_PRIVATE_SHOWN_ADAPTATION`, the owner,
 * 2026-11-29: "have them show up as normal in match history"): a password game's match is posted as any other, and one of
 * unknown privacy too -- LCM-15's `password: false` condition and the ledger's `password` reason no longer keep one out.
 */
const MATCH_HISTORY_LISTED = `m.ended = 'complete' AND m.ff_lobby = 0 AND m.map IS NOT NULL
  AND EXISTS (SELECT 1 FROM match_players p WHERE p.match_id = m.id AND p.account IS NOT NULL)`;
/**
 * LCM-18a: the history's matches oldest first by their close (`MATCH_CLOSE_SEQ_ADAPTATION`), strictly after the close
 * number `?1` (0 from the start: the numbers begin at 1), at most `?2` -- a seek on `matches_closed_seq`.
 */
export const MATCH_HISTORY_SQL = `SELECT m.* FROM matches m WHERE ${MATCH_HISTORY_LISTED}
  AND m.closed_seq > ?1 ORDER BY m.closed_seq LIMIT ?2`;
/** LCM-18a: the newest listed match (`?latest=1`), read back from the top of `matches_closed_seq`; no row with none. */
export const MATCH_HISTORY_LATEST_SQL = `SELECT m.* FROM matches m WHERE ${MATCH_HISTORY_LISTED}
  AND m.closed_seq IS NOT NULL ORDER BY m.closed_seq DESC LIMIT 1`;
/**
 * LCM-3's open match of a game (`ServiceStore.openMatchOf`), `?1` the room. LCM-18a: a lookup on `matches_room` (schema
 * 10), which also holds the order, where it scanned every match.
 */
export const OPEN_MATCH_OF_SQL = 'SELECT id FROM matches WHERE room = ?1 AND ended IS NULL ORDER BY started_at DESC, serial DESC LIMIT 1';
const ACCOUNT_MATCHES_PAGE_COLUMNS = `SELECT m.*, p.seat AS p_seat FROM match_players p JOIN matches m ON m.id = p.match_id
  WHERE p.account = ?1 AND m.ended IS NOT NULL`;
export const ACCOUNT_MATCHES_PAGE_SQL = `${ACCOUNT_MATCHES_PAGE_COLUMNS} ORDER BY m.started_at DESC, m.id DESC LIMIT ?2`;
export const ACCOUNT_MATCHES_PAGE_BEFORE_SQL = `${ACCOUNT_MATCHES_PAGE_COLUMNS} AND m.started_at <= ?2 AND (m.started_at < ?2 OR m.id < ?3)
  ORDER BY m.started_at DESC, m.id DESC LIMIT ?4`;
/** LCM-12: `ACCOUNT_MATCHES_PAGE_SQL`'s matches, the newest `?2`, counted per map and variant as the settings write it; no seat is read. */
export const ACCOUNT_MAP_COUNTS_SQL = `SELECT map, variant, count(*) AS matches FROM (
  SELECT m.map AS map, json_extract(m.settings_json, '$.variant') AS variant FROM match_players p JOIN matches m ON m.id = p.match_id
  WHERE p.account = ?1 AND m.ended IS NOT NULL ORDER BY m.started_at DESC, m.id DESC LIMIT ?2) WHERE map IS NOT NULL GROUP BY map, variant`;

/**
 * Version 9 (MS-4, the match stats plan; the spec's B2; product track, an adaptation): every match a host records, its
 * rounds, its seats and its events, and the hosts' replays -- outside the document, written by the `matchRecord` intake
 * (`./stats/matchRecords.ts`, `matchRows`), one transaction a part. `matches.id` is `<room>-<serial>-<startedAt>`
 * (`matchRowId`); `counted` 1 once the results worker folds that match's hand-over (`markMatchCounted`), else 0 with its
 * `reason`. Columns a part before its `open` cannot know are NULL until the `open` fills them. `settings_json` holds the
 * open part's settings (by `MATCH_SETTINGS_FIELDS`, the batch review's F2) and game type with central's own facts of the
 * game (`lobbyName`, `respawn`, `password`). A
 * replay's id is unique within its host only (`replays.ts`): the `replays` key is `(host, id)` (the MS-4 review's F1,
 * the spec's B2 amended by the controller). An older store had none: the tables start empty. MS-6's review F2: the public
 * fetch's `replaysWithId` reads by `replays_id` and the public listing's `replaysNewest` over every room by
 * `replays_started` (schema 9 unreleased, so its own DDL, a fresh store and the 8 -> 9 migration alike). PR #753's Codex P1:
 * `host_id`, the control link's authenticated host that wrote the match's first part -- every later part from another
 * host is refused (`matchRecords.ts`); `host` is the open's own text (the hosting player), not this. PR #753's third pass
 * P2-b: `rounds_by_host`, 1 once a part carried the seats' rounds won and lost as the room counts them -- then they are
 * stored as sent, and `countRounds` (every round credited by side) is only for a host that sends none.
 */
const SCHEMA_V9 = `
CREATE TABLE matches (id TEXT PRIMARY KEY, room TEXT NOT NULL, serial INTEGER NOT NULL, started_at INTEGER NOT NULL,
  ended_at INTEGER, ended TEXT CHECK (ended IS NULL OR ended IN ('complete','abandoned')), host TEXT, host_id TEXT NOT NULL, map TEXT, mode TEXT,
  settings_json TEXT CHECK (settings_json IS NULL OR json_valid(settings_json)), players_at_start INTEGER,
  counted INTEGER NOT NULL DEFAULT 0 CHECK (counted IN (0,1)),
  reason TEXT CHECK (reason IS NULL OR reason IN ('respawn','underFive','password','cpu','abandoned','void','pending')),
  replay_id TEXT, rounds_by_host INTEGER NOT NULL DEFAULT 0 CHECK (rounds_by_host IN (0,1))) STRICT;
CREATE TABLE match_rounds (match_id TEXT NOT NULL, round INTEGER NOT NULL, winner INTEGER, reason TEXT NOT NULL, ms INTEGER NOT NULL,
  PRIMARY KEY (match_id, round)) STRICT;
CREATE TABLE match_players (match_id TEXT NOT NULL, seat TEXT NOT NULL, account INTEGER, name TEXT NOT NULL DEFAULT '', side INTEGER,
  joined_in_progress INTEGER NOT NULL DEFAULT 0, played_ms INTEGER NOT NULL DEFAULT 0, kills INTEGER NOT NULL DEFAULT 0,
  deaths INTEGER NOT NULL DEFAULT 0, suicides INTEGER NOT NULL DEFAULT 0, team_kills INTEGER NOT NULL DEFAULT 0,
  head_shots INTEGER NOT NULL DEFAULT 0, hits INTEGER NOT NULL DEFAULT 0, shots INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0,
  bombs_planted INTEGER NOT NULL DEFAULT 0, bombs_defused INTEGER NOT NULL DEFAULT 0, rescues INTEGER NOT NULL DEFAULT 0,
  rounds_won INTEGER NOT NULL DEFAULT 0, rounds_lost INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (match_id, seat)) STRICT;
CREATE TABLE match_events (match_id TEXT NOT NULL, round INTEGER NOT NULL, seq INTEGER NOT NULL, tick INTEGER NOT NULL, kind TEXT NOT NULL,
  actor TEXT, target TEXT, weapon TEXT, part TEXT, how TEXT, PRIMARY KEY (match_id, round, seq)) STRICT;
CREATE TABLE replays (id TEXT NOT NULL, host TEXT NOT NULL, room TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL,
  map TEXT NOT NULL, rules_json TEXT NOT NULL CHECK (json_valid(rules_json)), ticks INTEGER NOT NULL,
  players_json TEXT NOT NULL CHECK (json_valid(players_json)), result_json TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  PRIMARY KEY (host, id)) STRICT;
CREATE INDEX match_players_account ON match_players (account, match_id);
CREATE INDEX matches_started ON matches (started_at);
CREATE INDEX matches_map ON matches (map);
CREATE INDEX replays_room ON replays (room, started_at);
CREATE INDEX IF NOT EXISTS replays_id ON replays (id);
CREATE INDEX IF NOT EXISTS replays_started ON replays (started_at);
`;

/**
 * Version 10 (LCM-6b, the LIVE cards plan; LCM.R4, the owner's "can we do assists??", 2026-11-09; product track, an
 * adaptation): `match_players.assists` and `match_players.damage` (the intake's sums of the round parts, replaced by the
 * close's, as kills; damage a whole number, rounded at intake by LCM.R15 (d)); `matches.ff_lobby` (an FF lobby's match,
 * 0 or 1 -- the column only, LCM-7 writes it); `matches.assists_tracked`, 1 once any part of the match carried assists,
 * so the match route can tell 0 assists from none counted. A schema 9 store's rows are kept, each new column 0.
 * LCM-18a (the LCM batch review, central-data; schema 10 unshipped, so it takes them): `matches.opened_at`
 * (`MATCH_OPENED_AT_ADAPTATION`, NULL on the rows before) and `matches.closed_seq` (`MATCH_CLOSE_SEQ_ADAPTATION`: the
 * ended rows numbered here once, by (`ended_at`, `id`); an open row NULL), the unique index `matches_closed_seq` (the
 * history's seek and its newest row) and `matches_room` (`OPEN_MATCH_OF_SQL`'s lookup and order).
 */
const SCHEMA_V10 = `
ALTER TABLE match_players ADD COLUMN assists INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_players ADD COLUMN damage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE matches ADD COLUMN ff_lobby INTEGER NOT NULL DEFAULT 0 CHECK (ff_lobby IN (0,1));
ALTER TABLE matches ADD COLUMN assists_tracked INTEGER NOT NULL DEFAULT 0 CHECK (assists_tracked IN (0,1));
ALTER TABLE matches ADD COLUMN opened_at INTEGER;
ALTER TABLE matches ADD COLUMN closed_seq INTEGER;
UPDATE matches SET closed_seq = o.n
  FROM (SELECT id, row_number() OVER (ORDER BY ended_at, id) AS n FROM matches WHERE ended IS NOT NULL) AS o WHERE matches.id = o.id;
CREATE UNIQUE INDEX matches_closed_seq ON matches (closed_seq);
CREATE INDEX matches_room ON matches (room, ended, started_at, serial);
`;

/**
 * Version 11 (WM-3, the weekend sprint's region move; product track, an adaptation): `matches.region`, the region of the
 * host that wrote the match as central's directory recorded it when the match's first part was taken
 * (`MatchRowsTx.ensureMatch`; `STATS_MATCH_REGION_ADAPTATION` reads it first). A schema 10 store's rows are backfilled at
 * the same open, inside its transaction, from the hosts file beside the store (`backfillMatchRegions`): each match its
 * host's region as that file records it then -- the history frozen as the pages read it the moment before; a host the file
 * does not hold, or no file, NULL (the API's fallback, the directory's region now).
 */
const SCHEMA_V11 = `
ALTER TABLE matches ADD COLUMN region TEXT;
`;

/**
 * The match damage step (WM-DATA task 4, the MATCH-DATA lane's design item (d); product track, an adaptation): a round part's
 * optional `startTick` (the recorder's round start tick) as `match_rounds.start_tick`, and its `damageDropped` (how many
 * damage events the record's cap dropped, oldest first) as `match_rounds.damage_dropped` -- NULL on every round before,
 * and on a round from a host that sends neither (an old host to a new central); its `damage` events as rows of the table
 * `match_damage`, keyed (match id, round, seq) as `match_events` is, so a match's rows read by its key's `match_id`
 * without a scan: `seq` the entry's place in the part's list, `attacker` a record seat or NULL (as a kill's `killer`),
 * `victim` a record seat, `weapon` text as a kill carries it, `part` the hit part's number, `health` the health taken as
 * sent. Never rows of `match_events`: its readers (the kill feed, the boards, the weapons) must not see them. Swept with
 * the events by the retention's prune (`pruneMatchEvents`). An older store's rows are kept, the two columns NULL.
 */
const SCHEMA_MATCH_DAMAGE = `
ALTER TABLE match_rounds ADD COLUMN start_tick INTEGER;
ALTER TABLE match_rounds ADD COLUMN damage_dropped INTEGER;
CREATE TABLE match_damage (match_id TEXT NOT NULL, round INTEGER NOT NULL, seq INTEGER NOT NULL, tick INTEGER NOT NULL,
  attacker TEXT, victim TEXT NOT NULL, weapon TEXT NOT NULL, part INTEGER NOT NULL, health REAL NOT NULL,
  PRIMARY KEY (match_id, round, seq)) STRICT;
`;

/**
 * WM-3: the validated hosts' file the 10 -> 11 backfill reads, beside the store in DATA_DIR -- `splitEnv.ts`'s
 * `HOSTS_FILE` (not imported: the store does not load the split's modules; `serviceStoreMigration.test.ts` holds the two equal).
 */
export const MATCH_REGION_HOSTS_FILE = 'hosts.json';

/**
 * WM-3: the schema 10 store's matches given their host's region from `dir`'s hosts file (`MATCH_REGION_HOSTS_FILE`), inside
 * the open's transaction, once (an open that migrates from below 11), and only where the region is still NULL. Each record
 * of the file with a text `hostId` and `region` -- a revoked one too, whose matches the pages label by it today -- sets its
 * matches'; a match whose host the file does not hold keeps NULL, as does every match with no file. A file that does not
 * read (half a hand edit) refuses the open (`corrupt`), so nothing is migrated and the store stays at 10 until it is fixed:
 * a backfill from no records would freeze NULLs. Answers the matches given a region.
 */
function backfillMatchRegions(db: Db, dir: string): number {
  const file = join(dir, MATCH_REGION_HOSTS_FILE);
  if (!existsSync(file)) return 0;
  let list: unknown;
  try { list = JSON.parse(readFileSync(file, 'utf8')); } catch { list = null; }
  if (!Array.isArray(list)) throw new StoreError('corrupt', `the hosts file beside the store (${MATCH_REGION_HOSTS_FILE}) does not read: the matches' regions (schema 11) are not backfilled -- fix it and open again`);
  const set = db.prepare('UPDATE matches SET region = ? WHERE host_id = ? AND region IS NULL');
  let n = 0;
  for (const r of list as unknown[]) {
    const o = r as { hostId?: unknown; region?: unknown } | null;
    if (typeof o !== 'object' || o === null || typeof o.hostId !== 'string' || typeof o.region !== 'string') continue;
    n += Number(set.run(o.region, o.hostId).changes);
  }
  return n;
}

/** The scoring an account that is gone leaves behind (`ServiceStore`'s results and voids read and write it): its numbers, no name. */
const SCHEMA_RETIRED = `
    CREATE TABLE IF NOT EXISTS retired_results (
      account_id INTEGER PRIMARY KEY, stats BLOB NOT NULL CHECK(length(stats)=256),
      last_result TEXT CHECK(last_result IS NULL OR json_valid(last_result)),
      rated_once INTEGER NOT NULL CHECK(rated_once IN (0,1))
    ) STRICT;
`;

/**
 * (ROLLING-SIGN-IN part A): a session's `renew` and `proved` (`SessionRow`). A session of
 * before this step was proved when it began (`created`), never now.
 */
const SCHEMA_ROLLING = `
ALTER TABLE sessions ADD COLUMN renew TEXT CHECK (renew IS NULL OR (length(renew) = 64 AND renew NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE sessions ADD COLUMN proved INTEGER NOT NULL DEFAULT 0;
UPDATE sessions SET proved = created;
`;

/** The tables every kind of store has, by the version of the first kind that brought each: `v1` makes `schema_version` and `meta`, and each later one builds on those before it. */
export const COMMON_SQL = Object.freeze({
  v1: SCHEMA_V1, v2: SCHEMA_V2, v3: SCHEMA_V3, v4: SCHEMA_V4, v5: SCHEMA_V5, v6: SCHEMA_V6, v7: SCHEMA_V7, v9: SCHEMA_V9, v10: SCHEMA_V10, v11: SCHEMA_V11,
  damage: SCHEMA_MATCH_DAMAGE, retired: SCHEMA_RETIRED, rolling: SCHEMA_ROLLING,
});

/** Runs one statement of a change. */
export type RowWriter = (sql: string, ...params: SQLInputValue[]) => void;

/** The rows one kind of store keeps in the document beside the common ones; every member is required. */
export interface OwnRows {
  /** Frozen with the document they are in. */
  freeze: (data: ServiceData) => void;
  /** What is wrong with them, or null. */
  wrong: (data: ServiceData, accounts: ReadonlyMap<number, unknown>) => string | null;
  /** The rows gone or replaced, taken out before any account is. */
  clear: (run: RowWriter, before: ServiceData, after: ServiceData) => void;
  /** The rows new or changed, written once every account is in. */
  write: (run: RowWriter, before: ServiceData, after: ServiceData) => void;
  /** Read back, as the members of the document they are. */
  read: (db: Db) => object;
}

/**
 * PSYNC-2: one kind of store: its versions, its steps and its own rows. Two kinds never open each other's file: the versions
 * from `PUBLIC_FIRST` on are the public one's, those below it are not. There is no conversion.
 */
export interface StoreKind {
  /** The server it belongs to, as its backups say it. */
  readonly server: string;
  /** The word its backups begin with. */
  readonly format: string;
  readonly first: number;
  readonly latest: number;
  /** Makes `version` of the version before it. */
  readonly step: (version: number, db: Db) => void;
  /** Whether it reads in what builds from before the database left in the folder, and a backup that does not say its server. */
  readonly older: boolean;
  /** Whether a restore over accounts must be asked for in words (`StoreOptions.replace`). */
  readonly asks: boolean;
  /** The tables a restore empties, children before their parents. */
  readonly tables: readonly string[];
  readonly own: OwnRows;
  /** In a restore's transaction, before a row is replaced: throws where the rows it keeps do not go with the backup. */
  readonly fits: (db: Db, data: ServiceData) => void;
  /** The highest account id the rows a restore keeps still name, or 0: never given again. */
  readonly named: (db: Db) => number;
}

/** The first version of a public store; every version of any other kind is below it, so each refuses the other by its number. */
export const PUBLIC_FIRST = 1000;

/** The record tables a restore empties (the schema's version and the meta stay); the sessions first (a restore logs every page out). */
export const RECORD_TABLES = ['sessions', 'loadouts', 'account_lists', 'friend_requests', 'remember_tokens', 'clan_members', 'clan_invitations', 'clan_messages', 'clans',
  'announcements', 'voids', 'accounts', 'counters'] as const;

const NO_ROWS: OwnRows = Object.freeze({ freeze: () => undefined, wrong: () => null, clear: () => undefined, write: () => undefined, read: () => ({}) });

/** What the public store's first version is made of, by name: an entry `COMMON_SQL` gains later is a step of its own here (1001 on). */
const PUBLIC_FIRST_PARTS = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v9', 'v10', 'v11', 'damage', 'retired'] as const;
const PUBLIC_STEPS: readonly ((db: Db) => void)[] = [
  (db) => { for (const part of PUBLIC_FIRST_PARTS) db.exec(COMMON_SQL[part]); },
  (db) => db.exec(COMMON_SQL.rolling),                                  // 1001, ROLLING-SIGN-IN
];

export const PUBLIC_KIND: StoreKind = Object.freeze({
  server: 'public', format: 's2u-public-backup', first: PUBLIC_FIRST, latest: PUBLIC_FIRST + PUBLIC_STEPS.length - 1,
  step: (version: number, db: Db) => { PUBLIC_STEPS[version - PUBLIC_FIRST]!(db); },
  older: false, asks: true, tables: RECORD_TABLES, own: NO_ROWS, fits: () => undefined, named: () => 0,
});

/** Whether a version is that of the other kind of store. */
const foreignTo = (kind: StoreKind, version: number): boolean => (version >= PUBLIC_FIRST) !== (kind.first >= PUBLIC_FIRST);
/** What a refusal of another kind's data ends with: the folder is somebody's, and stays. */
const refused = (kind: StoreKind): string => (kind.older ? 'refused; check DATA_DIR, and do not empty the folder' : 'refused; leave this folder as it is, and set DATA_DIR to a new, empty one');
const foreignVersion = (kind: StoreKind, version: number): StoreError => new StoreError('corrupt', `schema ${version} is that of another kind of server: ${refused(kind)}`);

/**
 * A look at a store that leaves the folder as it was. A read-only connection to a WAL store makes its `-wal` and `-shm` and
 * leaves them, so where there is no `-wal` the file is read as one nobody writes (`immutable`), which makes neither; where
 * there is one, its commits count and it is read with the file. On a Windows share, and by a Node before 22.15, it is read
 * where it lies, and those two files may stay beside it; the store itself is never changed.
 */
function look(file: string): Db {
  const wal = `${file}-wal`;
  if (existsSync(wal) && statSync(wal).size > 0) return peek(file);
  if (resolve(file).startsWith('\\\\')) return peek(file);                // a share's name (Windows) has no URL that SQLite takes
  const url = pathToFileURL(file);
  url.search = '?immutable=1';
  try {
    return new (sqlite().DatabaseSync)(url, { readOnly: true });
  } catch (e) {
    if ((e as { code?: unknown }).code !== 'ERR_INVALID_ARG_TYPE') throw e;
    return peek(file);                                                   // a Node before 22.15 takes no URL
  }
}

/**
 * Refuses a file of the other kind by a look that changes nothing in it: before its mode is narrowed, a connection that writes is
 * opened or a step is run. A file without a schema yet is nobody's.
 */
function refuseForeign(file: string, kind: StoreKind): void {
  if (!existsSync(file) || statSync(file).size === 0) return;
  let version: number | null = null;
  try {
    const db = look(file);
    try { if (hasSchema(db)) version = schemaVersion(db); } finally { db.close(); }
  } catch (e) {
    if (kind.older) return;                                              // the open itself says what is wrong with it, as ever
    throw e instanceof StoreError ? e : mapSqlite(e, 'corrupt');
  }
  if (version !== null && foreignTo(kind, version)) throw foreignVersion(kind, version);
}

/** Refuses a folder with files a build from before the database left, for a kind that does not read them in. */
function refuseOlder(dir: string, kind: StoreKind): void {
  if (kind.older) return;
  const left = [SERVICE_STORE_FILE, ...RESULTS_LINE_FILES].filter((f) => existsSync(join(dir, f)));
  if (left.length > 0) throw new StoreError('corrupt', `the data folder holds files of another kind of server (${left.join(', ')}): ${refused(kind)}`);
}

/**
 * SA-11c: an older store's results files read into `results_lines`, inside the open's transaction (all or nothing: a
 * file that cannot be read throws, and the open migrates nothing). Each line in the file's order, its text as it was; a
 * torn last line (a crash cut it) kept too. Answers the files read (the caller moves them aside after the commit).
 */
function importResultsFiles(db: Db, dir: string): ResultsLineFile[] {
  const read: ResultsLineFile[] = [];
  const insert = db.prepare('INSERT INTO results_lines (file, line) VALUES (?, ?)');
  for (const f of RESULTS_LINE_FILES) {
    const path = join(dir, f);
    if (!existsSync(path)) continue;
    // read in chunks, a line at a time: a ledger of a million lines (hundreds of MB) never held whole in memory
    forEachLineOfFile(path, (line) => { insert.run(f, line); });
    read.push(f);
  }
  return read;
}

/** SA-11c: the import's read size (4 MB): the file read a chunk at a time, its lines inserted as they come. */
const RESULTS_IMPORT_CHUNK_BYTES = 4 * 1024 * 1024;

/** SA-11c: lines inserted into a results file's, inside the caller's transaction; their ids in order. */
function insertResultsLines(db: Db, file: ResultsLineFile, lines: readonly string[]): number[] {
  const insert = db.prepare('INSERT INTO results_lines (file, line) VALUES (?, ?)');
  return lines.map((l) => Number(insert.run(file, l).lastInsertRowid));
}

/** SA-8a: a host result's seen row as `noteHostResults` takes it. */
export interface HostSeenNote {
  key: HostResultKey; outcome: HostResultOutcome; at: number; facts?: HostResultFacts; reason?: HostResultReason; sig?: string;
  /** SA-8e: refused past the dead-letter bound, its reason: a bounded row (at most `SPLIT_BOUNDED_ROWS_MAX_ADAPTATION` a game). */
  bounded?: string;
}

/**
 * SA-11c P2 (RESULTS-IN-THE-STORE): one change of the results' lines and the seen rows beside them, written in one
 * transaction (`ServiceStore.changeResults`, or inside a result's own change, `ServiceStore.applyResult`): lines added to
 * their files in order, journal lines (or any) deleted by id, host results' seen rows noted and forgotten.
 */
export interface ResultsChange {
  add?: readonly { file: ResultsLineFile; lines: readonly string[] }[];
  remove?: readonly number[];
  seen?: readonly HostSeenNote[];
  forget?: readonly HostResultKey[];
}

/** SA-11c P2: a results change checked before its transaction opens (`format`). */
function checkResultsChange(t: ResultsChange): void {
  for (const a of t.add ?? []) {
    if (!isResultsLineFile(a.file)) throw new StoreError('format', `not a results file: ${String(a.file)}`);
    if (!a.lines.every((l) => typeof l === 'string' && l.length > 0 && !l.includes('\n'))) throw new StoreError('format', 'a results line is one non-empty line');
  }
  if (!(t.remove ?? []).every((id) => Number.isSafeInteger(id) && id >= 1)) throw new StoreError('format', 'a results line\'s id');
  checkSeenNotes(t.seen ?? []);
  for (const k of t.forget ?? []) if (!isHostResultKey(k)) throw new StoreError('format', 'a host result key');
}

/** SA-11c P2: a results change written inside the caller's transaction; the added lines' ids, one list an `add`. */
function writeResultsChange(db: Db, t: ResultsChange): number[][] {
  const ids = (t.add ?? []).map((a) => insertResultsLines(db, a.file, a.lines));
  if (t.remove && t.remove.length > 0) {
    const del = db.prepare('DELETE FROM results_lines WHERE id = ?');
    for (const id of t.remove) del.run(id);
  }
  if (t.seen && t.seen.length > 0) noteSeenRows(db, t.seen);
  if (t.forget && t.forget.length > 0) forgetSeenRows(db, t.forget);
  return ids;
}

function checkSeenNotes(entries: readonly HostSeenNote[]): void {
  for (const e of entries) {
    if (!isHostResultKey(e.key) || (e.outcome !== 'journaled' && e.outcome !== 'refused') || !Number.isSafeInteger(e.at)) {
      throw new StoreError('format', 'a host result\'s seen row');
    }
  }
}

/**
 * SA-8a: host results' seen rows written inside the caller's transaction: each key's outcome, a `journaled` never
 * replaced by a `refused` (the journal's line is the stronger fact). Any other field of a game's row is kept as it was.
 */
function noteSeenRows(db: Db, entries: readonly HostSeenNote[]): void {
  const rows = new Map<number, SplitGameRow>();
  const changed = new Set<number>();
  for (const e of entries) {
    let row = rows.get(e.key.game);
    if (!row) rows.set(e.key.game, (row = readSplitGame(db, e.key.game)));
    const k = seenKeyText(e.key);
    if (row.seen[k]?.outcome === 'journaled') continue;
    // SA-8e: a bounded row only for a key with none yet (a refused key keeps its row exactly, SA-8c's F2) and only while
    // the game holds fewer than the cap
    if (e.bounded !== undefined && (row.seen[k] !== undefined
      || Object.values(row.seen).filter((x) => x.bounded !== undefined).length >= SPLIT_BOUNDED_ROWS_MAX_ADAPTATION)) continue;
    row.seen[k] = {
      outcome: e.outcome, at: e.at,
      ...(e.facts ? { facts: { roundsPlayed: e.facts.roundsPlayed, seal: e.facts.seal, terrorist: e.facts.terrorist, ...(e.facts.roundMs !== undefined ? { roundMs: e.facts.roundMs } : {}), ...(e.facts.emptied ? { emptied: true as const } : {}), ...(e.facts.humans !== undefined ? { humans: e.facts.humans } : {}) } } : {}),   // SA-33, SA-52, OT.R85
      ...(e.reason === 'guest' || e.reason === 'refused' ? { reason: e.reason } : {}),
      ...(typeof e.sig === 'string' && e.sig !== '' ? { sig: e.sig } : {}),         // SA-8c F1: the refused bytes' digest
      ...(e.bounded !== undefined ? { bounded: { why: e.bounded.slice(0, SPLIT_BOUNDED_WHY_MAX) } } : {}),   // SA-8e
    };
    changed.add(e.key.game);
  }
  // SA-8e's review L2: only the rows an entry changed are written -- a message whose every entry was skipped (its key's
  // row there, the cap reached) writes nothing
  for (const [game, row] of rows) if (changed.has(game)) writeSplitGame(db, game, row);
}

/** P4's review L2: host results' seen rows forgotten inside the caller's transaction. */
function forgetSeenRows(db: Db, keys: readonly HostResultKey[]): void {
  const rows = new Map<number, SplitGameRow>();
  for (const k of keys) {
    let row = rows.get(k.game);
    if (!row) rows.set(k.game, (row = readSplitGame(db, k.game)));
    delete row.seen[seenKeyText(k)];
  }
  for (const [game, row] of rows) writeSplitGame(db, game, row);
}

/**
 * SA-11c: the imported files moved into `results-imported-<at>/` beside the store, never deleted (the operator removes
 * them once `ledger export` is checked). A move that fails is logged; the store's lines stand.
 */
function moveImportedFiles(dir: string, files: readonly ResultsLineFile[], at: number): void {
  if (files.length === 0) return;
  const aside = join(dir, `${RESULTS_IMPORTED_DIR_PREFIX}${at}`);
  try {
    mkdirSync(aside, { recursive: true });
    for (const f of files) renameSync(join(dir, f), join(aside, f));
    storeLog({ level: 'info', msg: 'the results files imported into the store (schema 7) and moved aside', aside, files });
  } catch (e) {
    storeLog({ level: 'error', msg: 'the results files imported, not moved aside (the store\'s lines stand; move them by hand)', aside, error: String(e) });
  }
}

/**
 * SA-11c (the review's finding 1): results files left beside a store already at schema 7 -- its import committed, their
 * move cut by a crash or refused (a file held open on Windows) -- moved aside at the next open or restore, never imported
 * again (their lines are the store's); logged. A move that fails again is logged; readers pass the files by meanwhile
 * (`resultsLinesIn`).
 */
function moveLeftoverFiles(dir: string, at: number): void {
  const left = RESULTS_LINE_FILES.filter((f) => {
    try { return statSync(join(dir, f)).isFile(); } catch { return false; }
  });
  if (left.length === 0) return;
  const aside = join(dir, `${RESULTS_IMPORTED_DIR_PREFIX}${at}`);
  try {
    mkdirSync(aside, { recursive: true });
    for (const f of left) renameSync(join(dir, f), join(aside, f));
    storeLog({ level: 'warn', msg: 'results files left beside the store after their import (schema 7): moved aside, not imported again', aside, files: left });
  } catch (e) {
    storeLog({ level: 'error', msg: 'results files left beside the store after their import: not moved (passed by; move them by hand)', aside, files: left, error: String(e) });
  }
}


const COUNTER_KINDS = ['account', 'clan', 'clanMessage', 'clanInvitation', 'announcement'] as const;

/** SQLite's primary result codes the store maps (`errcode & 0xff`). */
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
const SQLITE_CORRUPT = 11;
const SQLITE_CONSTRAINT = 19;
const SQLITE_NOTADB = 26;

/**
 * Maps a `node:sqlite` error to a {@link StoreError}: the lock wait timed out `busy`; an unreadable or damaged file
 * `corrupt`; a constraint the whole-document check let through `constraint` (`format` for a change, `corrupt` for a
 * document read or imported). Anything else is thrown as it is.
 */
function mapSqlite(e: unknown, constraint: StoreErrorCode): unknown {
  if (e instanceof StoreError) return e;
  const err = e as { code?: unknown; errcode?: unknown; message?: unknown };
  if (err?.code !== 'ERR_SQLITE_ERROR' || typeof err.errcode !== 'number') return e;
  const primary = err.errcode & 0xff;
  const detail = String(err.message);
  if (primary === SQLITE_BUSY || primary === SQLITE_LOCKED) return new StoreError('busy', `the database is locked by another writer: ${detail}`);
  if (primary === SQLITE_CORRUPT || primary === SQLITE_NOTADB) return new StoreError('corrupt', `the database is unreadable: ${detail}`);
  if (primary === SQLITE_CONSTRAINT) return new StoreError(constraint, `the database refused the rows: ${detail}`);
  return e;
}

/**
 * Creates the database file if missing and narrows it to DATA_FILE_MODE on POSIX (an existing file too) before SQLite
 * opens it: SQLite takes an empty file as a new database, and its `-wal` and `-shm` take the database file's mode.
 */
function narrowDbFile(file: string): void {
  const fd = openSync(file, 'a', DATA_FILE_MODE);
  try {
    if (process.platform !== 'win32') fchmodSync(fd, DATA_FILE_MODE);
  } finally {
    closeSync(fd);
  }
}

/**
 * Opens a connection with the store's pragmas: SA-11b STORE-WAL-AND-SNAPSHOT (SA.R7) -- the write-ahead log (WAL:
 * Litestream streams it to the owner's bucket; the mode is the file's, so a store an earlier build left in DELETE
 * converts at its first open, and a build that sets DELETE again converts it back; its `-shm` is shared memory, which a
 * network or bind-mounted volume breaks: the data directory on a local disk, as the box's and compose's named volume
 * are; one writer process), every commit synced (FULL: the write-ahead log at each commit, so an ack sent after a commit
 * stands), a wait for the write lock (`busyMs`:
 * 5 s for an open or a restore, {@link CHANGE_BUSY_MS} for a change, which runs on the thread that ticks the rooms), the
 * foreign keys enforced. One connection per open and per change, closed after it (Windows cannot delete an open file).
 * The writer thread opens its connection with the same pragmas (`storePragmas`, `./storeWriter`).
 */
function connect(file: string, busyMs = 5000): Db {
  const db = new (sqlite().DatabaseSync)(file);
  try {
    for (const pragma of storePragmas(busyMs)) db.exec(pragma);
  } catch (e) {
    db.close();
    throw mapSqlite(e, 'corrupt');
  }
  return db;
}

/**
 * SA-11b's review: the error line for a database the WAL pragma left in another mode (`mode`, as `PRAGMA journal_mode`
 * reads it after `storePragmas`) -- SQLite keeps the old mode where WAL cannot work: a filesystem without shared memory
 * (a network or bind-mounted share), a read-only file. The store is not refused: in that mode its data is as safe as
 * before SA-11b, and `walcheck.sh` holds Litestream back; the line says what to fix. Null in WAL.
 */
export function walRefusal(mode: string, file: string): Record<string, unknown> | null {
  if (mode.toLowerCase() === 'wal') return null;
  return {
    level: 'error', file, mode,
    msg: `the store is not in WAL (SQLite kept '${mode}'): its data directory needs a local disk, never a network or bind-mounted share -- Litestream will not replicate it (walcheck.sh)`,
  };
}

/**
 * A connection's pragmas (`connect`'s; the writer thread's too): the lock's wait, the journal (WAL since SA-11b), the
 * sync, the keys. With no other connection open (no Litestream: development, the tests, a host's own store) each
 * connection's close checkpoints the log into the file and removes it; SQLite's automatic checkpoint is kept (the seat's
 * call 3: measured at the rehearsal).
 */
export function storePragmas(busyMs: number): string[] {
  return [`PRAGMA busy_timeout = ${Math.floor(busyMs)}`, 'PRAGMA journal_mode = WAL', 'PRAGMA synchronous = FULL', 'PRAGMA foreign_keys = ON'];
}

/**
 * LOAD-TEST READINESS (c) (an unpublished note; SVC-23c's owed "a create's store write still on the room's thread"): the
 * store's writer thread (`./storeWriter`), found beside this module as the hash's worker is (`storeWriter.mjs` in the
 * deploy's bundle, `storeWriter.ts` in development and the tests); null when it is not there, and a change meant for it
 * is then written on the calling thread, as before. A server adaptation with no original.
 */
export function storeWriterPath(): string | null {
  for (const name of ['./storeWriter.mjs', './storeWriter.ts']) {
    const path = fileURLToPath(new URL(name, import.meta.url));
    if (existsSync(path)) return path;
  }
  return null;
}

/**
 * The longest a caller waits for the writer thread's answer before it takes the write as failed: the writer's own wait
 * for the lock (CHANGE_BUSY_MS) and a slow disk's synced commit many times over. Past it a job not yet at its COMMIT is
 * cancelled (refused `busy`, nothing written); one at its COMMIT is waited for by its own caller, without a limit and
 * holding no thread, until it answers or its thread ends -- never judged before (the re-review's N1) -- and a synchronous
 * change asked meanwhile is refused `busy` at this bound (`settleWrite`, one deadline for its whole wait). A dead writer
 * is never waited for: its end wakes the wait at once. A server policy with no original.
 */
export const STORE_WRITER_WAIT_MS = 10_000;

/**
 * CRT (an adaptation; b0's log review 2026-11-11, relayed by the main controller 2f: central's stalls since v0.4.18 grew
 * to ~1 s while card traffic fell, so the next deploy must tell the store's blocking wait from the card renders): a
 * synchronous change that waited on the writer thread (`settleWrite`'s `Atomics.wait`, the one place this thread blocks on
 * another) this many ms or more logs one warn line, `{ msg: 'store wait', ms, outcome }` -- `taken` (the change in flight
 * landed or was cancelled, and this one goes on) or `busy` (refused at the bound). A shorter wait logs nothing.
 */
export const STORE_WAIT_LINE_MS_ADAPTATION = 50;

/**
 * The job flag's values (`./storeWriter`, "The job's flag"), handed to the writer with each job so the two threads name
 * them from one place: WAITING as posted, ANSWERED once the answer is on the port, DEAD (the thread ended before its
 * COMMIT), CANCELLED (the caller gave up before the COMMIT), COMMITTING, DEAD_COMMITTING (it ended after its COMMIT).
 */
export const STORE_WRITE_FLAG = { WAITING: 0, ANSWERED: 1, DEAD: 2, CANCELLED: 3, COMMITTING: 4, DEAD_COMMITTING: 5 } as const;

/** The process's one writer thread, started at its first job and never holding the process open; null until then. */
let sharedWriter: Worker | null = null;
/** The writer thread did not start (or ended): later changes are written on the calling thread. */
let writerGone = false;
/** The thread last started, kept after `writerDied` drops it, so its own late 'exit' is told from an older one's. */
let lastWorker: Worker | null = null;
/** The writer has said it is loaded and listening (`./storeWriter`'s 'ready'). */
let writerReady = false;
/** The threads that said 'ready': the crash log names it whatever `writerDied` cleared before the 'exit' came. */
const readyWorkers = new WeakSet<Worker>();
/** Callers of `storeWriterReady` waiting for the 'ready' (or the thread's end). */
const readyWaiters: ((ready: boolean) => void)[] = [];
/** Tests only (`setStoreWriterFault`): the next job's fault, and the wait in force. */
let nextFault: StoreWriterFault | null = null;
let writerWaitMs = STORE_WRITER_WAIT_MS;

type StoreLog = (entry: Record<string, unknown>) => void;
/** Where the writer thread's end is logged: `main.ts` hands its logger (`setStoreLog`); by default, one JSON line. */
let storeLog: StoreLog = (entry) => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
/** The logger the writer thread's end is reported to (`main.ts`'s). */
export function setStoreLog(log: StoreLog): void { storeLog = log; }

/** Starts the writer thread if it is not running and answers once it is ready (true) or gone (false). */
export function storeWriterReady(): Promise<boolean> {
  storeWriter();
  if (writerReady && sharedWriter) return Promise.resolve(true);
  if (writerGone) return Promise.resolve(false);
  return new Promise((ok) => readyWaiters.push(ok));
}

/** Tests only: the next job carries `fault` (`./storeWriter` `StoreWriterFault`), and the caller waits `waitMs` at most. */
export function setStoreWriterFault(fault: StoreWriterFault | null, waitMs: number = STORE_WRITER_WAIT_MS): void {
  nextFault = fault;
  writerWaitMs = waitMs;
}

/**
 * The flags of the jobs the writer holds now (every store's): its end, however it comes, marks each at once -- DEAD before
 * its COMMIT, DEAD_COMMITTING after -- and wakes its caller, so no caller waits out STORE_WRITER_WAIT_MS on a dead thread
 * (the batch review's F1). The thread's own exit hook does the same from its side (`./storeWriter`).
 */
const inFlightFlags = new Set<Int32Array>();

function markInFlightDead(): void {
  for (const flag of inFlightFlags) {
    if (Atomics.compareExchange(flag, 0, STORE_WRITE_FLAG.WAITING, STORE_WRITE_FLAG.DEAD) === STORE_WRITE_FLAG.COMMITTING) {
      Atomics.store(flag, 0, STORE_WRITE_FLAG.DEAD_COMMITTING);
    }
    Atomics.notify(flag, 0);
  }
}

/** Tests only: the writer thread ended (as `killStoreWriter` does, without its log) and forgotten, so the next job starts a new one. */
export async function resetStoreWriterForTests(): Promise<void> {
  const worker = lastWorker;
  lastWorker = null;
  markInFlightDead();
  worker?.removeAllListeners('exit');
  worker?.removeAllListeners('error');
  worker?.on('error', () => undefined);                          // a late 'error' of the old thread is not thrown (B1)
  if (worker) await worker.terminate();
  sharedWriter = null;
  writerGone = false;
  writerReady = false;
  nextFault = null;
  writerWaitMs = STORE_WRITER_WAIT_MS;
}

/**
 * Ends the writer thread from this side (tests: a crash as this thread sees it). Its jobs are marked first, here and now:
 * a change asked before its 'exit' event is heard is not held for the dead job.
 */
export function killStoreWriter(): void {
  markInFlightDead();
  void sharedWriter?.terminate();
}

/**
 * The re-review's N2: a job that finds its writer dead (DEAD, DEAD_COMMITTING) marks it gone at once, before its 'exit'
 * event is heard, so a job queued behind it is written on the calling thread instead of posted to the dead thread.
 */
function writerDied(worker: Worker): void {
  if (sharedWriter !== worker) return;
  sharedWriter = null;
  writerGone = true;
  writerReady = false;
}

/** The writer to hand a job to: started at the first ask, and handed jobs only once it has said it is ready (null till then). */
function storeWriter(): Worker | null {
  if (sharedWriter || writerGone) return writerReady ? sharedWriter : null;
  const path = storeWriterPath();
  if (path === null) { writerGone = true; return null; }
  try {
    const worker = new Worker(path);
    worker.unref();
    worker.on('message', (m: unknown) => {
      if (m !== 'ready' || sharedWriter !== worker) return;
      readyWorkers.add(worker);
      writerReady = true;
      for (const ok of readyWaiters.splice(0)) ok(true);
    });
    // A thread that ends drops out, logged once by its error's class (the batch review's F1): the jobs it held fail at once
    // (`markInFlightDead`), and every later change is written on the calling thread, as before the writer (no restart).
    let logged = false;
    const gone = (e?: unknown): void => {
      const ready = readyWorkers.has(worker);
      // Only the thread last started changes the state: an older one's late 'exit' leaves a newer writer as it is.
      if (lastWorker === worker) {
        sharedWriter = null;
        writerGone = true;
        writerReady = false;
        markInFlightDead();
        for (const ok of readyWaiters.splice(0)) ok(false);
      }
      if (logged) return;
      logged = true;
      try {
        storeLog({ level: 'error', msg: 'store writer crashed', ready, error: e instanceof Error ? e.constructor.name : typeof e === 'number' ? `exit ${e}` : 'exit' });
      } catch { /* a logger that throws must not take the store */ }
    };
    worker.on('error', gone);
    worker.on('exit', gone);
    sharedWriter = worker;
    lastWorker = worker;
  } catch {
    writerGone = true;
  }
  return null;
}

/** Only a browser-authenticated registration returns a worker-side admission check. */
export type CreateCheck = () => StoreWriteJob['admission'] | void;

/** One change handed to the writer thread and not yet taken back (`ServiceStore.commitOffThread`). */
interface WriteInFlight {
  flag: Int32Array;
  port: MessagePort;
  /** The thread it was handed to, and the database instance it was written against (the landed check's). */
  writer: Worker;
  instance: string;
  /** A synchronous change has waited out the whole deadline on its COMMIT once (the re-check's N5). */
  overdue?: boolean;
  draft: ServiceData;
  /** The caller's own fault, where one of the change's checks refuses it on the writer thread. */
  refused: () => Error;
  generation: number;
  result: unknown;
  outcome: { ok: true; value: unknown } | { ok: false; error: unknown } | null;
}

/** Runs `fn` in a `BEGIN IMMEDIATE` transaction: COMMIT after it, ROLLBACK on any throw. */
function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* the transaction is already gone */ }
    throw e;
  }
}

const hasSchema = (db: Db): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'").get() !== undefined;

const schemaVersion = (db: Db): number =>
  Number((db.prepare('SELECT max(version) AS v FROM schema_version').get() as { v: number | null }).v ?? 0);

/** Runs the kind's steps after `from` (0: from its first) up to its latest, recording each; inside the caller's transaction. */
function migrate(db: Db, from: number, now: number, kind: StoreKind): void {
  for (let v = Math.max(from + 1, kind.first); v <= kind.latest; v++) {
    kind.step(v, db);
    db.prepare('INSERT INTO schema_version (version, applied) VALUES (?, ?)').run(v, now);
  }
}

/** A change's wait for the write lock: short, as every room freezes while it waits (a live `.backup` holds the lock). */
const CHANGE_BUSY_MS = 250;

/**
 * The database's instance: a random id written when the schema is made and again by every restore, so a store whose
 * file was recreated under it sees `stale` even when the new file's generation equals its own. '' on a database made
 * before the instance existed (open gives it one).
 */
function readInstance(db: Db): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'instance'").get() as { value: string } | undefined;
  return row?.value ?? '';
}

function readGeneration(db: Db): number {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'generation'").get() as { value: string } | undefined;
  const g = Number(row?.value);
  if (!Number.isSafeInteger(g) || g < 1) throw new StoreError('corrupt', 'the generation');
  return g;
}

/**
 * OWNER-QUEUE 25: records the ladder's four-human cutoff (`LADDER_FOUR_FROM_META`) at `at` when the meta table has none;
 * an existing value is never overwritten (INSERT OR IGNORE, not `setMeta`). True when this call wrote it.
 */
function recordLadderFourFrom(db: Db, at: number): boolean {
  return Number(db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run(LADDER_FOUR_FROM_META, String(at)).changes) > 0;
}

/** OWNER-QUEUE 25: the recorded cutoff (epoch ms), or null when the meta table has none; a value not an integer is corrupt. */
function readLadderFourFrom(db: Db): number | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(LADDER_FOUR_FROM_META) as { value: string } | undefined;
  if (row === undefined) return null;
  const ms = Number(row.value);
  if (!Number.isSafeInteger(ms) || ms < 0) throw new StoreError('corrupt', "the ladder's four-human cutoff");
  return ms;
}

export const setMeta = (db: Db, key: string, value: string): void => {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
};

/**
 * Lane NAMES (`deletedNames.ts`; a service adaptation): a deleted name's hold (`DELETED_NAME_HOLD_MS_ADAPTATION`) is one
 * `meta` row, `name.hold.<the name's nameKey>`, its value the hold's end (ms) -- no schema step, so an older central
 * opens the store as it is (it reads no key it does not know). Written in the deletion's own transaction; deleted once
 * past (`pruneNameHolds`, and with the next deletion). The range below is every such key: `.` then `/` in byte order.
 */
const NAME_HOLD_META = 'name.hold.';
const NAME_HOLD_META_END = 'name.hold/';
const nameHoldKey = (name: string): string => `${NAME_HOLD_META}${nameKey(name)}`;

/** Lane NAMES: the exact forms a deleted account's name is matched under in a replay -- as stored, and as the room cleans it. */
function deletedNameForms(name: string): string[] {
  const clean = cleanAccountName(name);
  return clean === name ? [name] : [name, clean];
}

/**
 * Lane NAMES: a replay row's players relabelled (`relabelDeletedPlayers`, `DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`) for the
 * deleted accounts among `accounts` when they are a list of named entries; else as they are.
 */
function relabelRowPlayers(players: unknown, startedAt: number, deleted: readonly DeletedName[], accounts: readonly number[]): unknown {
  if (deleted.length === 0 || accounts.length === 0 || !Array.isArray(players)) return players;
  if (!players.every((p) => typeof p === 'object' && p !== null && typeof (p as { name?: unknown }).name === 'string')) return players;
  return relabelDeletedPlayers(players as { name: string }[], startedAt, deleted, accounts);
}

/**
 * Lane NAMES (`DELETED_PLAYER_NUMBERING_ADAPTATION`): the label a deleted account's seat of `matchId` takes, inside the
 * caller's transaction -- the label it already shows when no other seat of the match shows it, else the lowest label no
 * other seat of the match shows.
 */
function deletedSeatLabel(db: Db, matchId: string, seat: string, read = db.prepare('SELECT seat, name FROM match_players WHERE match_id = ?')): string {
  const rows = read.all(matchId) as { seat: string; name: string }[];
  const others = new Set(rows.filter((r) => r.seat !== seat).map((r) => r.name));
  const own = rows.find((r) => r.seat === seat)?.name;
  if (own !== undefined && isDeletedPlayerLabel(own) && !others.has(own)) return own;
  return nextDeletedPlayerLabel(others);
}

/**
 * Lane NAMES (`deletedNames.ts`): a deleted account's name taken off central's own rows, inside the deletion's own
 * transaction (a throw rolls the deletion back with it): its seats in `match_players` relabelled (`deletedSeatLabel`);
 * in the stored replay of each match it played (`matches.replay_id` on the match's host) the entries of exactly its
 * name -- its seat's name at that match, or the account's -- relabelled (`relabelDeletedPlayers`,
 * `DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`; the earlier deletions' entries already show their labels, so the numbering
 * follows the deletions' order); the name held until `now + DELETED_NAME_HOLD_MS_ADAPTATION` (`nameHoldKey`), the holds
 * already past deleted in the same write. Read through the account's own rows (`match_players_account`), never a scan
 * of every replay. `match_events`, `match_damage` and `matches.host` name SEATS (the account id as text), never a name:
 * the match route resolves them through the relabelled rows.
 */
export function relabelDeletedIn(db: Db, id: number, name: string, now: number): void {
  const seats = db.prepare(`SELECT p.match_id, p.seat, p.name, m.host_id, m.replay_id FROM match_players p JOIN matches m ON m.id = p.match_id
    WHERE p.account = ?`).all(id) as { match_id: string; seat: string; name: string; host_id: string; replay_id: string | null }[];
  // the second reader's cost finding: each statement prepared once for the whole pass, not once a seat
  const readSeats = db.prepare('SELECT seat, name FROM match_players WHERE match_id = ?');
  const setSeat = db.prepare('UPDATE match_players SET name = ? WHERE match_id = ? AND seat = ?');
  const readReplay = db.prepare('SELECT started_at, players_json FROM replays WHERE host = ? AND id = ?');
  const setReplay = db.prepare('UPDATE replays SET players_json = ? WHERE host = ? AND id = ?');
  for (const r of seats) setSeat.run(deletedSeatLabel(db, r.match_id, r.seat, readSeats), r.match_id, r.seat);
  const done = new Set<string>();
  for (const r of seats) {
    if (r.replay_id === null || done.has(`${r.host_id} ${r.replay_id}`)) continue;
    done.add(`${r.host_id} ${r.replay_id}`);
    const stored = readReplay.get(r.host_id, r.replay_id) as { started_at: number; players_json: string } | undefined;
    if (!stored) continue;
    const players = JSON.parse(stored.players_json) as unknown;
    const names = [...new Set([r.name, ...deletedNameForms(name)])];     // the seat's name as read before its relabel above
    const next = relabelRowPlayers(players, Number(stored.started_at), [{ id, names, at: now }], [id]);
    if (next !== players) setReplay.run(JSON.stringify(next), r.host_id, r.replay_id);
  }
  setMeta(db, nameHoldKey(name), String(now + DELETED_NAME_HOLD_MS_ADAPTATION));
  db.prepare('DELETE FROM meta WHERE key >= ? AND key < ? AND CAST(value AS INTEGER) <= ?').run(NAME_HOLD_META, NAME_HOLD_META_END, now);
}

/** SVC-23g: the restore markers owed to the ledger (`RESTORES_OWED_META`); none when the key is absent. */
function readRestoresOwed(db: Db): RestoreLine[] {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(RESTORES_OWED_META) as { value: string } | undefined;
  if (row === undefined) return [];
  let list: unknown;
  try { list = JSON.parse(row.value); } catch { throw new StoreError('corrupt', 'the restore markers owed'); }
  if (!Array.isArray(list) || !list.every(isRestoreLine)) throw new StoreError('corrupt', 'the restore markers owed');
  return list;
}

/** SVC-23g: whether `x` is a restore's marker (`RestoreLine`) -- the ledger's readers' check too. */
export function isRestoreLine(x: unknown): x is RestoreLine {
  const r = x as Partial<RestoreLine> | null;
  return typeof r === 'object' && r !== null && r.kind === 'restore' && typeof r.instance === 'string' && r.instance !== ''
    && Array.isArray(r.marks) && r.marks.every((m) => typeof m === 'object' && m !== null && Number.isSafeInteger(m.account) && Number.isSafeInteger(m.seq));
}

/** SVC-23g: the instances of the restore markers the store's ledger holds (an unreadable line passed by). SA-11c: its table. */
function restoresInLedger(db: Db): Set<string> {
  const held = new Set<string>();
  const rows = db.prepare('SELECT line FROM results_lines WHERE file = ? AND instr(line, ?) > 0 ORDER BY id').all(RESULTS_AUDIT_FILE, '"restore"') as { line: string }[];
  for (const { line } of rows) {
    if (!line.includes('"restore"')) continue;
    try { const x: unknown = JSON.parse(line); if (isRestoreLine(x)) held.add(x.instance); } catch { /* not a line */ }
  }
  return held;
}

/**
 * Lines written whole and synced, appended to `file` (owner-only on POSIX, as the store's files): the one append of the
 * results' files -- the ledger (the queue's lines, a void's, a restore's marker), the journal, the dead letters, the
 * flags (`stats/results.ts`, `stats/void.ts`). SVC-23g's review: a file that does not end in a newline (an append a crash
 * or ENOSPC cut part-way) gets one first, so the fragment is a line of its own, which every reader passes by, and the new
 * lines are whole -- glued onto the fragment they were one unreadable line, a restore's marker lost with it.
 */
export function appendLinesSynced(file: string, lines: readonly string[]): void {
  if (lines.length === 0) return;
  const fd = openSync(file, 'a+', DATA_FILE_MODE);
  try {
    const size = fstatSync(fd).size;
    let lead = '';
    if (size > 0) {
      const last = Buffer.alloc(1);
      readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== 0x0a) lead = '\n';
    }
    const buf = Buffer.from(lead + lines.map((l) => `${l}\n`).join(''), 'utf8');
    let off = 0;
    while (off < buf.length) {
      const n = writeSync(fd, buf, off, buf.length - off);
      if (n <= 0) throw new Error(`write: ${n} bytes written of ${buf.length - off}`);
      off += n;
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export const blobOf = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, 'base64'));

/**
 * Codex C49 finding 4 (product adaptation; deploy/discord-accounts.md's notice keeps "the numerical scoring record" only):
 * the bytes a deleted profile's retired record keeps. Kept: +0x00..+0x33 (`RECORD_LAYOUT`, match `stats/accountStats.ts`)
 * -- the version, the packed bits of +0x01..+0x03 (hit percentage, team, leader, gender and the carried unknown bits ride
 * in the same bytes), the rating, ladder position, minutes, seconds, rounds won and lost, kills, the games and bonus
 * objectives word and the eight counters: all the results queue and the void read and write. Zeroed: +0x34..+0xff -- the
 * player-written text (clan tag +0x34, clan name +0x40, hometown +0x60, description +0x9f) and the unread tail (+0xe1..).
 */
const RETIRED_SCORING_BYTES = 0x34;
export function retiredScoringBytes(stats: Uint8Array): Uint8Array {
  const out = new Uint8Array(stats.length);
  out.set(stats.subarray(0, RETIRED_SCORING_BYTES));
  return out;
}
const ladderOf = (ladder: number[] | null): string | null => (ladder === null ? null : JSON.stringify(ladder));

/** A clan's own row and members, without its invitations and messages (which are rows of their own). */
const clanCore = (c: ClanRecord): string =>
  JSON.stringify([c.id, c.name, c.leaderId, c.memberIds, c.stats, c.ladder, c.disbanded]);

interface InvitationRow { clanId: number; inv: ClanInvitation }
interface MessageRow { clanId: number; msg: ClanMessage }
const invitationsOf = (d: ServiceData): InvitationRow[] => d.clans.flatMap((c) => c.invitations.map((inv) => ({ clanId: c.id, inv })));
const messagesOf = (d: ServiceData): MessageRow[] => d.clans.flatMap((c) => c.messages.map((msg) => ({ clanId: c.id, msg })));

/**
 * Writes the rows in which `after` differs from `before` (the store's mirror of what the database holds): the records
 * gone deleted, the changed ones upserted, a changed account's or clan's lists deleted and inserted again, the counters
 * set. Children are cleared before their parents go and inserted after their parents (and every account) are in.
 */
function writeDiff(db: Db, before: ServiceData, after: ServiceData, own: OwnRows): void {
  const cache = new Map<string, ReturnType<Db['prepare']>>();
  const run = (sql: string, ...params: SQLInputValue[]): void => {
    let stmt = cache.get(sql);
    if (!stmt) cache.set(sql, (stmt = db.prepare(sql)));
    stmt.run(...params);
  };
  const diff = <T, K>(was: T[], now: T[], key: (x: T) => K, same: (a: T, b: T) => boolean): { gone: T[]; changed: T[]; added: T[] } => {
    const old = new Map(was.map((x) => [key(x), x]));
    const live = new Set(now.map(key));
    const changed: T[] = [];
    const added: T[] = [];
    for (const x of now) {
      const o = old.get(key(x));
      if (o === undefined) added.push(x);
      else if (!same(o, x)) changed.push(x);
    }
    return { gone: was.filter((x) => !live.has(key(x))), changed, added };
  };
  // A record the change did not copy is the mirror's own object (frozen: unchanged), so identity answers first and only a
  // copied or new record is compared by its JSON (NET-STORE, research 223 §5).
  const json = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

  const accounts = diff(before.accounts, after.accounts, (a) => a.id, json);
  own.clear(run, before, after);
  const clans = diff(before.clans, after.clans, (c) => c.id, (a, b) => a === b || clanCore(a) === clanCore(b));
  // The invitations and messages live in their clan's record: a clan the change did not copy holds the same ones, so only
  // the clans whose object differs (copied, new or gone) are walked -- an invitation moved between two clans is in both.
  const was = new Map(before.clans.map((c) => [c.id, c]));
  const touched = new Set(after.clans.filter((c) => was.get(c.id) !== c).map((c) => c.id));
  const live = new Set(after.clans.map((c) => c.id));
  for (const c of before.clans) if (!live.has(c.id)) touched.add(c.id);
  const only = (d: ServiceData): ServiceData => ({ ...d, clans: d.clans.filter((c) => touched.has(c.id)) });
  const invitations = diff(invitationsOf(only(before)), invitationsOf(only(after)), (r) => r.inv.id,
    (a, b) => a.clanId === b.clanId && json(a.inv, b.inv));
  const messages = diff(messagesOf(only(before)), messagesOf(only(after)), (r) => r.msg.id, (a, b) => a.clanId === b.clanId && json(a.msg, b.msg));
  const announcements = diff(before.announcements, after.announcements, (x) => x.id, json);
  const voids = diff(before.voids, after.voids, (v) => voidKey(v.match), json);

  // 1. Clear the lists of every account and clan rewritten or gone, and the rows gone.
  for (const a of [...accounts.gone, ...accounts.changed]) {
    run('DELETE FROM account_lists WHERE account_id = ?', a.id);
    run('DELETE FROM friend_requests WHERE account_id = ?', a.id);
    run('DELETE FROM remember_tokens WHERE account_id = ?', a.id);
    run('DELETE FROM loadouts WHERE account_id = ?', a.id);
  }
  for (const c of [...clans.gone, ...clans.changed]) run('DELETE FROM clan_members WHERE clan_id = ?', c.id);
  for (const r of invitations.gone) run('DELETE FROM clan_invitations WHERE id = ?', r.inv.id);
  for (const r of messages.gone) run('DELETE FROM clan_messages WHERE id = ?', r.msg.id);
  for (const x of announcements.gone) run('DELETE FROM announcements WHERE id = ?', x.id);
  for (const v of voids.gone) run('DELETE FROM voids WHERE match = ?', voidKey(v.match));
  for (const c of clans.gone) run('DELETE FROM clans WHERE id = ?', c.id);
  for (const a of accounts.gone) run('DELETE FROM accounts WHERE id = ?', a.id);

  // 2. The parents: every account before any clan (a clan's leader is an account).
  for (const a of [...accounts.changed, ...accounts.added]) {
    run(`INSERT INTO accounts (id, name, name_key, password_hash, stats, ladder, created, last_result, last_audit, rated_once) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key, password_hash = excluded.password_hash,
      stats = excluded.stats, ladder = excluded.ladder, created = excluded.created, last_result = excluded.last_result,
      last_audit = excluded.last_audit, rated_once = excluded.rated_once`,
    a.id, a.name, nameKey(a.name), a.passwordHash, blobOf(a.stats), ladderOf(a.ladder), a.created,
    a.lastResult === null ? null : JSON.stringify(a.lastResult), a.lastAudit === null ? null : JSON.stringify(a.lastAudit), a.ratedOnce ? 1 : 0);
  }
  own.write(run, before, after);
  for (const c of [...clans.changed, ...clans.added]) {
    run(`INSERT INTO clans (id, name, name_key, leader_id, stats, ladder, disbanded) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key, leader_id = excluded.leader_id,
      stats = excluded.stats, ladder = excluded.ladder, disbanded = excluded.disbanded`,
    c.id, c.name, nameKey(c.name), c.leaderId, blobOf(c.stats), ladderOf(c.ladder), c.disbanded ? 1 : 0);
  }

  // 3. The lists, in their order (pos).
  for (const a of [...accounts.changed, ...accounts.added]) {
    a.friends.forEach((other, pos) => run('INSERT INTO account_lists (account_id, kind, pos, other_id) VALUES (?, \'friend\', ?, ?)', a.id, pos, other));
    a.ignored.forEach((other, pos) => run('INSERT INTO account_lists (account_id, kind, pos, other_id) VALUES (?, \'ignored\', ?, ?)', a.id, pos, other));
    a.friendRequests.forEach((r, pos) => run('INSERT INTO friend_requests (account_id, pos, from_id, at) VALUES (?, ?, ?, ?)', a.id, pos, r.from, r.at));
    a.tokens.forEach((t, pos) => run('INSERT INTO remember_tokens (hash, account_id, pos, created, last_used, chain, chain_born, retired) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      t.hash, a.id, pos, t.created, t.lastUsed, t.chain, t.chainBorn, JSON.stringify(t.retired)));
    (a.loadouts ?? []).forEach((l, pos) => {
      for (const side of LOADOUT_SIDES) {
        const p = l[side];
        run(`INSERT INTO loadouts (account_id, pos, mission, side, char_set, item0, item1, item2, item3, item4, valid)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, a.id, pos, l.mission, side, p?.charSet ?? null,
        ...(p ? p.items : [null, null, null, null, null]), p === null ? null : p.valid ? 1 : 0);
      }
    });
  }
  for (const c of [...clans.changed, ...clans.added]) {
    c.memberIds.forEach((m, pos) => run('INSERT INTO clan_members (clan_id, account_id, pos) VALUES (?, ?, ?)', c.id, m, pos));
  }

  // 4. The rows with ids of their own: the changed ones before the new (an invitation decided before another is sent).
  for (const { clanId, inv } of [...invitations.changed, ...invitations.added]) {
    run(`INSERT INTO clan_invitations (id, clan_id, target_id, message, status, response_message, response_time) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET clan_id = excluded.clan_id, target_id = excluded.target_id, message = excluded.message,
      status = excluded.status, response_message = excluded.response_message, response_time = excluded.response_time`,
    inv.id, clanId, inv.targetId, inv.message, inv.status, inv.responseMessage, inv.responseTime);
  }
  for (const { clanId, msg } of [...messages.changed, ...messages.added]) {
    run('INSERT INTO clan_messages (id, clan_id, text) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET clan_id = excluded.clan_id, text = excluded.text',
      msg.id, clanId, msg.text);
  }
  for (const x of [...announcements.changed, ...announcements.added]) {
    run(`INSERT INTO announcements (id, body, "from", "to") VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET body = excluded.body, "from" = excluded."from", "to" = excluded."to"`, x.id, x.body, x.from, x.to);
  }
  for (const v of [...voids.changed, ...voids.added]) {
    run(`INSERT INTO voids (match, room, serial, started_at, at, line) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(match) DO UPDATE SET at = excluded.at, line = excluded.line`,
    voidKey(v.match), v.match.room, v.match.serial, v.match.startedAt, v.at, JSON.stringify(v.line));
  }

  // 5. The counters.
  for (const kind of COUNTER_KINDS) {
    if (before.next[kind] !== after.next[kind] || before === EMPTY) {
      run('INSERT INTO counters (kind, next) VALUES (?, ?) ON CONFLICT(kind) DO UPDATE SET next = excluded.next', kind, after.next[kind]);
    }
  }
}

/** The empty document a full write (an import, a restore, a new database) is diffed against. */
const EMPTY: ServiceData = Object.freeze(emptyData()) as ServiceData;

/** Reads every row back into the document, in the store's order; the caller validates it whole. */
function loadData(db: Db, own: OwnRows): ServiceData {
  type Row = Record<string, SQLInputValue>;
  const all = (sql: string): Row[] => db.prepare(sql).all() as Row[];
  const num = (v: unknown): number => v as number;
  const str = (v: unknown): string => v as string;
  const b64 = (v: unknown): string => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : String(v));
  const ladder = (v: unknown): number[] | null => (v === null ? null : (JSON.parse(str(v)) as number[]));

  const next = {} as ServiceData['next'];
  for (const r of all('SELECT kind, next FROM counters')) next[str(r.kind) as keyof ServiceData['next']] = num(r.next);

  const clanOf = new Map<number, number>();
  const members = new Map<number, number[]>();
  for (const r of all('SELECT clan_id, account_id FROM clan_members ORDER BY clan_id, pos')) {
    clanOf.set(num(r.account_id), num(r.clan_id));
    members.set(num(r.clan_id), [...(members.get(num(r.clan_id)) ?? []), num(r.account_id)]);
  }
  const lists = new Map<string, number[]>();
  for (const r of all('SELECT account_id, kind, other_id FROM account_lists ORDER BY account_id, kind, pos')) {
    const k = `${num(r.account_id)}:${str(r.kind)}`;
    lists.set(k, [...(lists.get(k) ?? []), num(r.other_id)]);
  }
  // SVC-16: a schema 5 or older database (read for the migration's backup) has no friend_requests: none pending.
  const asked = new Map<number, FriendRequestRecord[]>();
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'friend_requests'").get() !== undefined) {
    for (const r of all('SELECT account_id, from_id, at FROM friend_requests ORDER BY account_id, pos')) {
      asked.set(num(r.account_id), [...(asked.get(num(r.account_id)) ?? []), { from: num(r.from_id), at: num(r.at) }]);
    }
  }
  // SVC-03a: a schema 4 or older database (read for the migration's backup) has no chain columns: each token the first
  // of its own chain, as `migrateDocument` makes it.
  const chained = (db.prepare('PRAGMA table_info(remember_tokens)').all() as { name: string }[]).some((c) => c.name === 'chain');
  const tokens = new Map<number, RememberToken[]>();
  for (const r of all(`SELECT hash, account_id, created, last_used${chained ? ', chain, chain_born, retired' : ''} FROM remember_tokens ORDER BY account_id, pos`)) {
    const id = num(r.account_id);
    const t: RememberToken = chained
      ? { hash: str(r.hash), created: num(r.created), lastUsed: num(r.last_used), chain: str(r.chain), chainBorn: num(r.chain_born), retired: JSON.parse(str(r.retired)) as string[] }
      : { hash: str(r.hash), created: num(r.created), lastUsed: num(r.last_used), chain: str(r.hash), chainBorn: num(r.created), retired: [] };
    tokens.set(id, [...(tokens.get(id) ?? []), t]);
  }
  // An account's loadouts in their table's order (pos), the two sides' rows folded into one record; none, no key.
  const loadouts = new Map<number, LoadoutRecord[]>();
  for (const r of all('SELECT account_id, pos, mission, side, char_set, item0, item1, item2, item3, item4, valid FROM loadouts ORDER BY account_id, pos, side')) {
    const list = loadouts.get(num(r.account_id)) ?? [];
    loadouts.set(num(r.account_id), list);
    let rec = list[list.length - 1];
    if (rec === undefined || list.length - 1 !== num(r.pos)) {
      if (num(r.pos) !== list.length) throw new StoreError('corrupt', `account ${num(r.account_id)} loadout ${str(r.mission)} position`);
      rec = { mission: str(r.mission), seal: null, terrorist: null };
      list.push(rec);
    } else if (rec.mission !== str(r.mission)) throw new StoreError('corrupt', `account ${num(r.account_id)} loadout ${str(r.mission)} position`);
    const side = str(r.side) as LoadoutSide;
    rec[side] = r.char_set === null ? null : {
      charSet: num(r.char_set), items: [num(r.item0), num(r.item1), num(r.item2), num(r.item3), num(r.item4)], valid: num(r.valid) === 1,
    };
  }
  // SVC-07: a schema 1 or 2 database (read for the migration's backup) has no result columns: no mark, no entry.
  const results = (db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).some((c) => c.name === 'last_result');
  const json = <T>(v: unknown): T | null => (v === null || v === undefined ? null : (JSON.parse(str(v)) as T));
  // SVC-23a: a schema 3 or older database (read for the migration's backup) has no flag and no voids: false, none.
  const flags = (db.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).some((c) => c.name === 'rated_once');
  const columns = `id, name, password_hash, stats, ladder, created${results ? ', last_result, last_audit' : ''}${flags ? ', rated_once' : ''}`;
  const accounts: AccountRecord[] = all(`SELECT ${columns} FROM accounts ORDER BY id`).map((r) => ({
    id: num(r.id), name: str(r.name), passwordHash: str(r.password_hash), stats: b64(r.stats), ladder: ladder(r.ladder),
    friends: lists.get(`${num(r.id)}:friend`) ?? [], ignored: lists.get(`${num(r.id)}:ignored`) ?? [],
    clanId: clanOf.get(num(r.id)) ?? null, tokens: tokens.get(num(r.id)) ?? [], created: num(r.created),
    ...(loadouts.has(num(r.id)) ? { loadouts: loadouts.get(num(r.id))! } : {}),
    lastResult: json<ResultMark>(r.last_result), lastAudit: json<AuditEntry>(r.last_audit), ratedOnce: flags && num(r.rated_once) === 1,
    friendRequests: asked.get(num(r.id)) ?? [],
  }));

  const invitations = new Map<number, ClanInvitation[]>();
  for (const r of all('SELECT id, clan_id, target_id, message, status, response_message, response_time FROM clan_invitations ORDER BY id')) {
    const inv: ClanInvitation = {
      id: num(r.id), targetId: num(r.target_id), message: str(r.message), status: num(r.status) as InvitationStatus,
      responseMessage: str(r.response_message), responseTime: r.response_time === null ? null : num(r.response_time),
    };
    invitations.set(num(r.clan_id), [...(invitations.get(num(r.clan_id)) ?? []), inv]);
  }
  const messages = new Map<number, ClanMessage[]>();
  for (const r of all('SELECT id, clan_id, text FROM clan_messages ORDER BY id')) {
    messages.set(num(r.clan_id), [...(messages.get(num(r.clan_id)) ?? []), { id: num(r.id), text: str(r.text) }]);
  }
  const clans: ClanRecord[] = all('SELECT id, name, leader_id, stats, ladder, disbanded FROM clans ORDER BY id').map((r) => ({
    id: num(r.id), name: str(r.name), leaderId: num(r.leader_id), memberIds: members.get(num(r.id)) ?? [], stats: b64(r.stats),
    ladder: ladder(r.ladder), invitations: invitations.get(num(r.id)) ?? [], messages: messages.get(num(r.id)) ?? [],
    disbanded: num(r.disbanded) === 1,
  }));
  const announcements: Announcement[] = all('SELECT id, body, "from", "to" FROM announcements ORDER BY id').map((r) => ({
    id: num(r.id), body: str(r.body), from: num(r.from), to: r.to === null ? null : num(r.to),
  }));
  // Every member row's clan exists (the foreign key); an orphaned one would leave an account pointing at no clan, which
  // the whole-document check refuses.
  const hasVoids = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'voids'").get() !== undefined;
  const voids: VoidRecord[] = hasVoids
    ? all('SELECT room, serial, started_at, at, line FROM voids ORDER BY at, rowid').map((r) => ({
      match: { room: num(r.room), serial: num(r.serial), startedAt: num(r.started_at) }, at: num(r.at), line: JSON.parse(str(r.line)) as Record<string, unknown>,
    }))
    : [];
  return { v: SERVICE_STORE_VERSION, next, accounts, clans, announcements, voids, ...own.read(db) };
}

/** Reads, then validates the rows whole: any failure is `corrupt` (a refused database, never reset). */
function loadValid(db: Db, own: OwnRows): { data: ServiceData; generation: number; instance: string } {
  const quick = db.prepare('PRAGMA quick_check').all() as { quick_check: string }[];
  if (quick.length !== 1 || quick[0]!.quick_check !== 'ok') throw new StoreError('corrupt', `quick_check: ${quick.map((r) => r.quick_check).join('; ')}`);
  let data: ServiceData;
  try {
    data = loadData(db, own);
  } catch (e) {
    if (e instanceof SyntaxError) throw new StoreError('corrupt', 'a ladder, a mark, an audit entry, a void or a rotated-out list is not JSON');
    throw e;
  }
  return { data: validateData(data, own), generation: readGeneration(db), instance: readInstance(db) };
}

// --- MS-4: the match rows (schema 9; the match stats plan, the spec's B2; product track, an adaptation) ---

/** A match's identity: its `room` the game id (a number in the results' `MatchId`, text in the record), its serial and start. */
export interface MatchRowKey { room: number | string; serial: number; startedAt: number }
/** `matches.id`: the growth path's `<room>-<serial>-<startedAt>` (the spec's B2). */
export const matchRowId = (m: MatchRowKey): string => `${m.room}-${m.serial}-${m.startedAt}`;
// 'underFive' is a historical name: below `LADDER_MIN_PLAYERS_AT_START` (now four). Kept: the CHECK above lists it (a schema step to rename).
/** Why a match is not counted (the spec's B2); null once counted. */
export type MatchReason = 'unranked' | 'respawn' | 'underFive' | 'password' | 'cpu' | 'abandoned' | 'void' | 'pending';
export interface MatchRow {
  id: string; room: string; serial: number; startedAt: number; endedAt: number | null; ended: 'complete' | 'abandoned' | null;
  host: string | null;
  /** PR #753 P1: the authenticated host (the control link's `hostId`) that wrote the match's first part; never served. */
  hostId: string;
  map: string | null; mode: string | null; settings: Record<string, unknown> | null; playersAtStart: number | null;
  counted: boolean; reason: MatchReason | null; replayId: string | null;
  /** LCM-6b (schema 10): true once any part of the match carried assists; false for a host that sends none, and before. */
  assistsTracked: boolean;
  /** LCM-18a (`MATCH_OPENED_AT_ADAPTATION`): central's clock at the open; null without one. Absent in a hand-made row: null. */
  openedAt?: number | null;
  /** LCM-18a (`MATCH_CLOSE_SEQ_ADAPTATION`): the close's number; null while open. Absent in a hand-made row: null. */
  closedSeq?: number | null;
  /** WM-3 (schema 11): the writing host's region when the match was written; null with none known. Absent in a hand-made row: null. */
  region?: string | null;
}
/** A seat's counters, as `match_players` holds them. */
export interface MatchPlayerCounts {
  playedMs: number; kills: number; deaths: number; suicides: number; teamKills: number; headShots: number; hits: number; shots: number; score: number;
  bombsPlanted: number; bombsDefused: number; rescues: number;
  /** LCM-6b (schema 10; LCM.R4): the match's assists and damage (a whole number), 0 when the host sends none. */
  assists: number; damage: number;
}
export interface MatchPlayerRow extends MatchPlayerCounts {
  seat: string; account: number | null; name: string; side: number | null; joinedInProgress: boolean; roundsWon: number; roundsLost: number;
}
/**
 * A match's round. WM-DATA task 4: `startTick` and `damageDropped` present only when the round's part carried
 * them (stored NULL otherwise, and then absent from the row, so an old round reads as it did).
 */
export interface MatchRoundRow { round: number; winner: number | null; reason: string; ms: number; startTick?: number; damageDropped?: number }
/**
 * WM-DATA task 4 (`match_damage`): one damage event of a round, as the round part's `damage` entry carried it
 * (`seq` its place in that list): `attacker` a record seat or null (a kill's `killer`'s encoding), `victim` a record seat,
 * `weapon` text as a kill's, `part` the hit part's number, `health` the health taken as sent.
 */
export interface MatchDamageRow { round: number; seq: number; tick: number; attacker: string | null; victim: string; weapon: string; part: number; health: number }
export interface MatchEventRow {
  round: number; seq: number; tick: number; kind: string; actor: string | null; target: string | null; weapon: string | null; part: string | null; how: string | null;
}
/** A replay's row to persist (`HostedReplayRow`'s public fields, its times as ms, its host). */
export interface ReplayRowIn {
  variant?: MapVariant; id: string; host: string; room: string; startedAt: number; endedAt: number; map: string; rules: unknown; ticks: number; players: unknown; result?: unknown;
  /** Lane NAMES: the host's row's `accounts` (the game's seats), read for the relabel (`DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`), never stored. */
  accounts?: readonly number[];
}
/**
 * REPLAY-MAP-VARIANT (LATER 1799; product track, an adaptation, no schema change): `variant` -- the `settings.variant` of the
 * match of the same host whose `replay_id` is this row (`matchVariantOf`'s rule: only a MAP_VARIANTS pair with the row's map);
 * authored worlds also preserve the sidecar identity when the match never arrives.
 */
export interface ReplayRowOut extends Omit<ReplayRowIn, 'result'> { result: unknown }
/** The `replays` columns a row is read with (`replayRowOf`). */
const REPLAY_COLUMNS = `id, host, room, started_at, ended_at, map, rules_json, ticks, players_json, result_json,
  (SELECT json_extract(m.settings_json, '$.variant') FROM matches m WHERE m.replay_id = replays.id AND m.host_id = replays.host ORDER BY m.id LIMIT 1) AS match_variant`;
/** Replay inventory can outlive the host and has no required match join, so the authored world is told by the row itself:
 * its `map` column holds the world's own id, every other row's its stem. Never in `rules_json`: v0.4.44, which central's box
 * may swap back to over this same store, serves that value as `rules`, and its page refuses the whole listing for one that
 * is no string; a map word it does not know it lists as it is (`test/crossroadsXmasRollback.test.ts`).
 * Never use a sidecar as a ranking input. The recording itself verifies the exact revision. */
function replayMapColumn(row: ReplayRowIn): string {
  return row.map === CROSSROADS_XMAS.stem && row.variant === 'xmas' ? CROSSROADS_XMAS.id : row.map;
}

/** A `replays` row as `ReplayRowOut`. */
function replayRowOf(r: Record<string, unknown>): ReplayRowOut {
  const event = r['map'] === CROSSROADS_XMAS.id;                          // `replayMapColumn`
  const map = event ? CROSSROADS_XMAS.stem : String(r['map']);
  const variant = event ? 'xmas' : r['match_variant'];
  return {
    id: String(r['id']), host: String(r['host']), room: String(r['room']), startedAt: Number(r['started_at']), endedAt: Number(r['ended_at']), map,
    rules: JSON.parse(String(r['rules_json'])) as unknown, ticks: Number(r['ticks']), players: JSON.parse(String(r['players_json'])) as unknown,
    result: r['result_json'] === null ? null : JSON.parse(String(r['result_json'])) as unknown,
    ...(isMapVariant(variant) && mapVariant(map, variant) ? { variant } : {}),   // as `matchVariantOf`
  };
}
/** A hosted replay's room key (`readHostedReplayRow`'s form): `game/<MAP>/<game id>`. */
const REPLAY_GAME_ROOM = /^game\/([^/]+)\/(\d+)$/;

const PLAYER_COLUMNS: readonly [keyof MatchPlayerCounts, string][] = [
  ['playedMs', 'played_ms'], ['kills', 'kills'], ['deaths', 'deaths'], ['suicides', 'suicides'], ['teamKills', 'team_kills'], ['headShots', 'head_shots'],
  ['hits', 'hits'], ['shots', 'shots'], ['score', 'score'], ['bombsPlanted', 'bombs_planted'], ['bombsDefused', 'bombs_defused'], ['rescues', 'rescues'],
  ['assists', 'assists'], ['damage', 'damage'],                          // LCM-6b: schema 10
];

/** A `match_players` row as `MatchRowsTx` gives it. */
function matchPlayerRowOf(r: Record<string, unknown>): MatchPlayerRow {
  const counts = Object.fromEntries(PLAYER_COLUMNS.map(([k, c]) => [k, Number(r[c])])) as unknown as MatchPlayerCounts;
  return {
    seat: String(r['seat']), account: r['account'] === null ? null : Number(r['account']), name: String(r['name']), side: r['side'] === null ? null : Number(r['side']),
    joinedInProgress: Number(r['joined_in_progress']) === 1, ...counts, roundsWon: Number(r['rounds_won']), roundsLost: Number(r['rounds_lost']),
  };
}

function matchRowOf(r: Record<string, unknown>): MatchRow {
  const num = (k: string): number | null => (r[k] === null ? null : Number(r[k]));
  // The existing reason CHECK has no map exclusion. Store the policy in settings and settle with counted=0, reason=NULL.
  // Old rows never had this flag. Explicit reasons (including pending, void, cpu and abandoned) still win.
  const settings = r['settings_json'] === null ? null : JSON.parse(String(r['settings_json'])) as Record<string, unknown>;
  const counted = Number(r['counted']) === 1;
  const reason = !counted && r['reason'] === null && settings?.['unrankedMap'] === true ? 'unranked' : r['reason'] as MatchReason | null;
  return {
    id: String(r['id']), room: String(r['room']), serial: Number(r['serial']), startedAt: Number(r['started_at']), endedAt: num('ended_at'),
    ended: r['ended'] as MatchRow['ended'], host: r['host'] as string | null, hostId: String(r['host_id']), map: r['map'] as string | null, mode: r['mode'] as string | null,
    settings, playersAtStart: num('players_at_start'),
    counted, reason, replayId: r['replay_id'] as string | null,
    assistsTracked: Number(r['assists_tracked']) === 1, openedAt: num('opened_at'), closedSeq: num('closed_seq'),
    region: typeof r['region'] === 'string' ? r['region'] : null,
  };
}

/**
 * CEN-REPLAY-INVENTORY (product track; a browser-era adaptation of the service, no original -- it changes no row stored and
 * no join made): one host's inventory read once, so `replaceHostReplays` costs one scan of `matches`, not one a row
 * (`matches.replay_id` has no index, and no schema step is taken for one). `named`: each replay id a match of the host
 * names, to the lowest such match id (`ORDER BY id LIMIT 1`'s answer), kept current as the inventory joins rows; `stored`:
 * each of the host's rows as its columns are stored (room, started_at, ended_at, map, rules_json, ticks, players_json,
 * result_json), kept current as rows are written.
 */
interface ReplayInventory { named: Map<string, string>; stored: Map<string, readonly unknown[]> }

/** CEN-REPLAY-INVENTORY: `host`'s inventory as `ReplayInventory` reads it, inside the caller's transaction. */
function readReplayInventory(db: Db, host: string): ReplayInventory {
  const named = new Map<string, string>();
  for (const r of db.prepare('SELECT id, replay_id FROM matches WHERE host_id = ? AND replay_id IS NOT NULL ORDER BY id').all(host) as { id: string; replay_id: string }[]) {
    if (!named.has(r.replay_id)) named.set(r.replay_id, r.id);         // the first in SQLite's own order: the lowest
  }
  const stored = new Map<string, readonly unknown[]>();
  for (const r of db.prepare('SELECT id, room, started_at, ended_at, map, rules_json, ticks, players_json, result_json FROM replays WHERE host = ?').all(host) as Record<string, unknown>[]) {
    stored.set(String(r['id']), [r['room'], r['started_at'], r['ended_at'], r['map'], r['rules_json'], r['ticks'], r['players_json'], r['result_json']]);
  }
  return { named, stored };
}

/**
 * MS-4: a replay's row upserted (`(host, id)`) and joined to its match; the match joined, or null. Inside the caller's transaction.
 * CEN-REPLAY-INVENTORY: with `inv` (its host's, `readReplayInventory`), a row stored as sent is not written again and the
 * named match is read from `inv.named`; without it (`putReplay`), the statements run as they always have.
 */
function upsertReplay(db: Db, row: ReplayRowIn, toleranceMs: number, inv?: ReplayInventory, deleted: readonly DeletedName[] = []): string | null {
  // Lane NAMES: a deleted account's name never stored again from a host's copy -- every intake naming it relabelled
  // (`relabelRowPlayers` by the row's `accounts`; a row without them, as stored)
  const players = relabelRowPlayers(row.players, row.startedAt, deleted, row.accounts ?? []);
  const columns: readonly unknown[] = [row.room, row.startedAt, row.endedAt, replayMapColumn(row), JSON.stringify(row.rules), row.ticks, JSON.stringify(players),
    row.result === undefined ? null : JSON.stringify(row.result)];
  const was = inv?.stored.get(row.id);
  if (!was || was.length !== columns.length || was.some((v, i) => v !== columns[i])) {
    db.prepare(`INSERT INTO replays (id, host, room, started_at, ended_at, map, rules_json, ticks, players_json, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (host, id) DO UPDATE SET room = excluded.room, started_at = excluded.started_at, ended_at = excluded.ended_at,
      map = excluded.map, rules_json = excluded.rules_json, ticks = excluded.ticks, players_json = excluded.players_json, result_json = excluded.result_json`)
      .run(row.id, row.host, ...(columns as (string | number | null)[]));
    inv?.stored.set(row.id, columns);
  }
  const room = REPLAY_GAME_ROOM.exec(row.room);
  if (!room) return null;
  // PR #753's third pass P2-a: a match of this host naming the replay (its record's `replayId`) is its match, whatever
  // their starts -- the timestamp join below only the fallback (a host that sends none), and only onto a match not joined
  const named = inv
    ? inv.named.get(row.id)
    : (db.prepare('SELECT id FROM matches WHERE replay_id = ? AND host_id = ? ORDER BY id LIMIT 1').get(row.id, row.host) as { id: string } | undefined)?.id;
  if (named !== undefined) return named;
  // PR #753 fold review F2: only a match of the replay's own host (`host_id`) -- another host's row with its room and
  // start (read off the public page) never sets nor replaces its replay_id
  const hit = db.prepare(`SELECT id FROM matches WHERE room = ? AND started_at BETWEEN ? AND ? AND (map IS NULL OR map = ?) AND host_id = ? AND replay_id IS NULL
    ORDER BY abs(started_at - ?), id LIMIT 1`).get(room[2]!, row.startedAt - toleranceMs, row.startedAt + toleranceMs, room[1]!, row.host, row.startedAt) as { id: string } | undefined;
  if (!hit) return null;
  db.prepare('UPDATE matches SET replay_id = ? WHERE id = ?').run(row.id, hit.id);
  inv?.named.set(row.id, hit.id);                                     // a later row of the same id sees it, as the per-row read would
  return hit.id;
}

/**
 * MS-4: a host's replays deleted, and each match naming one of those ids unjoined when no other host's row keeps the id
 * (`matches.replay_id` is the spec's id alone). Inside the caller's transaction.
 */
function deleteReplays(db: Db, host: string, ids: readonly string[]): void {
  const del = db.prepare('DELETE FROM replays WHERE host = ? AND id = ?');
  const unjoin = db.prepare('UPDATE matches SET replay_id = NULL WHERE replay_id = ? AND NOT EXISTS (SELECT 1 FROM replays WHERE id = ?)');
  for (const id of ids) { del.run(host, id); unjoin.run(id, id); }
}

/**
 * CEN-REPLAY-INVENTORY (product track; a browser-era adaptation of the service, no original): the rows of `host` its
 * inventory no longer names, deleted. No match is touched: one keeps naming its replay (`matches.replay_id`), so a file
 * missing from one list and back in the next is that match's again -- by its name, since a hosted game's file begins in the
 * lobby and its start alone would not find the match. A match whose named replay no host holds answers no link
 * (`resolvePublicReplay`). A replay the host's retention swept is `deleteReplays`' (`dropReplays`): its match let go.
 * Inside the caller's transaction.
 */
function deleteInventoryReplays(db: Db, host: string, ids: readonly string[]): void {
  const del = db.prepare('DELETE FROM replays WHERE host = ? AND id = ?');
  for (const id of ids) del.run(host, id);
}

/** The ledger's verdict on a match (the MS-4 review's F4/F5): its fold counted it, a void took it out, or a limit excluded it. */
export type LedgerVerdict = 'counted' | 'void' | 'respawn' | 'underFive' | 'password';
/** An excluded result's limit (`results.ts` `LimitName`) as a match row's reason. */
const limitReason = (limit: unknown): LedgerVerdict | null =>
  (limit === 'players' ? 'underFive' : limit === 'respawn' || limit === 'password' ? limit : null);

/** An account's kills with one weapon (`ServiceStore.accountWeaponKills`). */
export interface WeaponKills { weapon: string; counted: boolean; kills: number; headShots: number; teamKills: number }
/**
 * An adaptation: a player's counted kills by weapon are kept for this many players, the one read longest ago the first to
 * go, and each for this long at most: a change made in the file by another program is seen by then. At worst about 20 MB.
 */
export const COUNTED_WEAPONS_KEPT_ADAPTATION = { accounts: 2000, ms: 10 * 60 * 1000 } as const;

/**
 * MS-4: one part's writes of the match rows, inside the transaction `ServiceStore.matchRows` holds -- no write here
 * commits alone. The intake's rules (what a part writes, idempotence, the reason) are `./stats/matchRecords.ts`'s.
 */
export class MatchRowsTx {
  /** The matches whose end, count, seats or events this write touched (`ServiceStore.matchRows`). */
  readonly touched = new Set<string>();
  /** Those of them that counted when `settle` came to them: it may have taken that away. */
  readonly counted = new Set<string>();

  constructor(private readonly db: Db) {}

  match(id: string): MatchRow | null {
    const r = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? matchRowOf(r) : null;
  }

  /**
   * The row made from a part's identity when there is none (`pending`, the open's columns NULL), bound to `hostId` (PR #753
   * P1: the writing host; an existing row's is kept); true when made. WM-3: `region`, the host's region then (schema 11),
   * written with the row and never again -- an existing row's is kept; none given, NULL.
   */
  ensureMatch(id: string, key: { room: string; serial: number; startedAt: number }, hostId: string, region: string | null = null): boolean {
    return this.db.prepare("INSERT OR IGNORE INTO matches (id, room, serial, started_at, host_id, counted, reason, region) VALUES (?, ?, ?, ?, ?, 0, 'pending', ?)")
      .run(id, key.room, key.serial, key.startedAt, hostId, region).changes > 0;
  }

  /**
   * The open part's columns; LCM-7: `ff_lobby` (schema 10's column) from central's record of the game, absent 0. LCM-18a:
   * `opened_at`, central's clock when it took the open (`MATCH_OPENED_AT_ADAPTATION`), absent NULL.
   */
  openMatch(id: string, o: { host: string; map: string; mode: string; settings: Record<string, unknown>; playersAtStart: number; ffLobby?: boolean; openedAt?: number }): void {
    this.db.prepare('UPDATE matches SET host = ?, map = ?, mode = ?, settings_json = ?, players_at_start = ?, ff_lobby = ?, opened_at = ? WHERE id = ?')
      .run(o.host, o.map, o.mode, JSON.stringify(o.settings), o.playersAtStart, o.ffLobby === true ? 1 : 0, o.openedAt ?? null, id);
  }

  /** LCM-13 (LCM.R17 (e)): the match marked an FF lobby's (`ff_lobby = 1`) at its close; never cleared. */
  markFfLobby(id: string): void {
    this.db.prepare('UPDATE matches SET ff_lobby = 1 WHERE id = ?').run(id);
  }

  /**
   * LCM-15 (`MATCH_CLOSE_PASSWORD_ADAPTATION`): the match's settings' `password` fact at its close when it has none (its
   * open lost: settings made `{ password }`); a fact already there (the open's) is never overwritten.
   */
  markPasswordIfUnknown(id: string, password: boolean): void {
    this.db.prepare(`UPDATE matches SET settings_json = json_set(coalesce(settings_json, '{}'), '$.password', json(?))
      WHERE id = ? AND json_type(coalesce(settings_json, '{}'), '$.password') IS NULL`).run(password ? 'true' : 'false', id);
  }

  /**
   * The close's end, and the state (`counted`, `reason`) the intake settled. LCM-18a: the close takes its number here, in
   * its own transaction (`MATCH_CLOSE_SEQ_ADAPTATION`: the greatest given plus one, read off `matches_closed_seq`), once.
   */
  settle(id: string, o: { ended?: 'complete' | 'abandoned'; endedAt?: number; counted?: boolean; reason?: MatchReason | null }): void {
    this.touched.add(id);
    if ((this.db.prepare('SELECT counted FROM matches WHERE id = ?').get(id) as { counted: number } | undefined)?.counted === 1) this.counted.add(id);
    if (o.ended !== undefined) {
      this.db.prepare(`UPDATE matches SET ended = ?, ended_at = ?, closed_seq = coalesce(closed_seq, (SELECT coalesce(max(closed_seq), 0) + 1 FROM matches))
        WHERE id = ?`).run(o.ended, o.endedAt ?? null, id);
    }
    if (o.counted !== undefined) this.db.prepare('UPDATE matches SET counted = ? WHERE id = ?').run(o.counted ? 1 : 0, id);
    if (o.reason !== undefined) this.db.prepare('UPDATE matches SET reason = ? WHERE id = ?').run(o.reason === 'unranked' ? null : o.reason, id);
  }

  players(id: string): MatchPlayerRow[] {
    return (this.db.prepare('SELECT * FROM match_players WHERE match_id = ? ORDER BY rowid').all(id) as Record<string, unknown>[]).map(matchPlayerRowOf);
  }

  /** One seat's row of a match, null with none. */
  player(id: string, seat: string): MatchPlayerRow | null {
    const r = this.db.prepare('SELECT * FROM match_players WHERE match_id = ? AND seat = ?').get(id, seat) as Record<string, unknown> | undefined;
    return r === undefined ? null : matchPlayerRowOf(r);
  }

  /** A seat made with zero counts when it has no row. */
  ensurePlayer(id: string, seat: string, account: number | null): void {
    this.touched.add(id);
    this.db.prepare('INSERT OR IGNORE INTO match_players (match_id, seat, account) VALUES (?, ?, ?)').run(id, seat, account);
  }

  /** A seat's identity at the open (its counts as they are). */
  seatPlayer(id: string, seat: string, o: { account: number | null; name: string; side: number; joinedInProgress: boolean }): void {
    this.ensurePlayer(id, seat, o.account);
    // Lane NAMES (`deletedNames.ts`): a deleted account's seat -- its scoring kept in `retired_results` at its deletion --
    // is written with its label, never the name a host still sends (a match open at the deletion, a later part)
    const deleted = o.account !== null && this.db.prepare('SELECT 1 AS one FROM retired_results WHERE account_id = ?').get(o.account) !== undefined;
    this.db.prepare('UPDATE match_players SET account = ?, name = ?, side = ?, joined_in_progress = ? WHERE match_id = ? AND seat = ?')
      .run(o.account, deleted ? deletedSeatLabel(this.db, id, seat) : o.name, o.side, o.joinedInProgress ? 1 : 0, id, seat);
  }

  /** A round's per-seat counts added to the seat's (summed over the rounds); LCM-6b: its assists and damage too. */
  addRoundCounts(id: string, seat: string, account: number | null, c: { kills: number; deaths: number; score: number; rescues: number; assists: number; damage: number }): void {
    this.ensurePlayer(id, seat, account);
    this.db.prepare(`UPDATE match_players SET kills = kills + ?, deaths = deaths + ?, score = score + ?, rescues = rescues + ?, assists = assists + ?, damage = damage + ?
      WHERE match_id = ? AND seat = ?`).run(c.kills, c.deaths, c.score, c.rescues, c.assists, c.damage, id, seat);
  }

  /** LCM-6b: the match marked `assists_tracked` (a part carried assists); never cleared. */
  markAssistsTracked(id: string): void {
    this.db.prepare('UPDATE matches SET assists_tracked = 1 WHERE id = ?').run(id);
  }

  /** The close's totals for a seat, in place of the rounds' sums. */
  setTotals(id: string, seat: string, account: number | null, t: MatchPlayerCounts): void {
    this.ensurePlayer(id, seat, account);
    this.db.prepare(`UPDATE match_players SET ${PLAYER_COLUMNS.map(([, c]) => `${c} = ?`).join(', ')} WHERE match_id = ? AND seat = ?`)
      .run(...PLAYER_COLUMNS.map(([k]) => t[k]), id, seat);
  }

  /**
   * PR #753 P2-b: a seat's rounds won and lost as the host's room counts them (the value at the part's round end, or the
   * close's), stored as sent; the match marked `rounds_by_host`, so `countRounds` leaves its seats alone.
   */
  setRounds(id: string, seat: string, account: number | null, won: number, lost: number): void {
    this.ensurePlayer(id, seat, account);
    this.db.prepare('UPDATE match_players SET rounds_won = ?, rounds_lost = ? WHERE match_id = ? AND seat = ?').run(won, lost, id, seat);
    this.db.prepare('UPDATE matches SET rounds_by_host = 1 WHERE id = ?').run(id);
  }

  /** PR #753 P2-a: the replay the record names (its open's or its close's `replayId`), joined. */
  setReplay(id: string, replayId: string): void {
    this.db.prepare('UPDATE matches SET replay_id = ? WHERE id = ?').run(replayId, id);
  }

  /**
   * Each seat's rounds won and lost, from the rounds' winners and its side (a draw neither) -- every round of the match by
   * side, so a joiner gets those before it came and a leaver those after it left. PR #753 P2-b: only for a host that
   * sends none (`rounds_by_host` 0); a match whose parts carried the room's own counts is left as they set it.
   */
  countRounds(id: string): void {
    if ((this.db.prepare('SELECT rounds_by_host FROM matches WHERE id = ?').get(id) as { rounds_by_host: number } | undefined)?.rounds_by_host === 1) return;
    this.db.prepare(`UPDATE match_players SET
      rounds_won = (SELECT count(*) FROM match_rounds r WHERE r.match_id = match_players.match_id AND r.winner IS NOT NULL AND r.winner = match_players.side),
      rounds_lost = (SELECT count(*) FROM match_rounds r WHERE r.match_id = match_players.match_id AND r.winner IS NOT NULL AND r.winner <> match_players.side)
      WHERE match_id = ? AND side IS NOT NULL`).run(id);
  }

  hasRound(id: string, round: number): boolean {
    return this.db.prepare('SELECT 1 FROM match_rounds WHERE match_id = ? AND round = ?').get(id, round) !== undefined;
  }

  addRound(id: string, r: MatchRoundRow): void {
    // WM-DATA task 4: the start tick and the dropped count NULL when the part carried none
    this.db.prepare('INSERT INTO match_rounds (match_id, round, winner, reason, ms, start_tick, damage_dropped) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, r.round, r.winner, r.reason, r.ms, r.startTick ?? null, r.damageDropped ?? null);
  }

  /** WM-DATA task 4: one damage event of a round, in `match_damage` -- never a row of `match_events`. */
  addDamage(id: string, d: MatchDamageRow): void {
    this.db.prepare('INSERT INTO match_damage (match_id, round, seq, tick, attacker, victim, weapon, part, health) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, d.round, d.seq, d.tick, d.attacker, d.victim, d.weapon, d.part, d.health);
  }

  addEvent(id: string, e: MatchEventRow): void {
    this.touched.add(id);
    this.db.prepare('INSERT INTO match_events (match_id, round, seq, tick, kind, actor, target, weapon, part, how) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, e.round, e.seq, e.tick, e.kind, e.actor, e.target, e.weapon, e.part, e.how);
  }

  /**
   * The replay of a match's game started within `toleranceMs` of it, nearest first, joined; its id or null. PR #753 P2-a:
   * the fallback for a record naming none -- a match already joined (its replay's row came first, naming it) kept.
   */
  joinReplay(id: string, toleranceMs: number): string | null {
    const m = this.match(id);
    if (!m || m.map === null) return null;
    if (m.replayId !== null) return m.replayId;
    // PR #753 fold review F2: only a replay of the match's own host (`host_id`)
    const hit = this.db.prepare('SELECT id FROM replays WHERE room = ? AND started_at BETWEEN ? AND ? AND host = ? ORDER BY abs(started_at - ?), id LIMIT 1')
      .get(`game/${m.map}/${m.room}`, m.startedAt - toleranceMs, m.startedAt + toleranceMs, m.hostId, m.startedAt) as { id: string } | undefined;
    if (!hit) return null;
    this.db.prepare('UPDATE matches SET replay_id = ? WHERE id = ?').run(hit.id, id);
    return hit.id;
  }

  /**
   * The audit ledger's verdict on `key` from its newest `lookback` lines, newest first: a void line of it (`void`), its
   * fold's match entry (`counted`), or an excluded result's line (its limit as a reason) -- else null. The lines are
   * filtered in SQL on the match's `"startedAt":<n>` (as `restoresInLedger` filters on `"restore"`) and only the hits
   * parsed (the MS-4 review's F2): a close never parses the ledger's unrelated lines.
   */
  ledgerVerdict(key: { room: number; serial: number; startedAt: number }, lookback: number): LedgerVerdict | null {
    const same = (m: unknown): boolean => {
      const x = m as { room?: unknown; serial?: unknown; startedAt?: unknown } | null;
      return !!x && x.room === key.room && x.serial === key.serial && x.startedAt === key.startedAt;
    };
    const hits = this.db.prepare(`SELECT line FROM (SELECT id, line FROM results_lines WHERE file = ? ORDER BY id DESC LIMIT ?)
      WHERE instr(line, ?) > 0 ORDER BY id DESC`).all(RESULTS_AUDIT_FILE, lookback, `"startedAt":${JSON.stringify(key.startedAt)}`) as { line: string }[];
    for (const { line } of hits) {
      let x: Record<string, unknown>;
      try { x = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      if (x['kind'] === 'void' && same(x['match'])) return 'void';
      if (x['kind'] === 'match' && same((x['mark'] as { match?: unknown } | undefined)?.match)) return 'counted';
      const limited = x['kind'] === 'excluded' && same(x['match']) ? limitReason(x['limit']) : null;
      if (limited) return limited;
    }
    return null;
  }
}

export class ServiceStore implements LoadoutStore {
  /** PSYNC-2: which kind of store this class opens: here the public one. */
  static readonly kind: StoreKind = PUBLIC_KIND;
  protected get kind(): StoreKind { return (this.constructor as typeof ServiceStore).kind; }
  protected data: ServiceData;
  protected readonly now: () => number;
  private readonly beforeCommit: (() => void) | undefined;
  /** The database's `meta.generation` as this store last read or wrote it; another writer moves it (`stale`). */
  private generation: number;
  /** The database's `meta.instance` as this store read or wrote it; a recreated or restored file has another (`stale`). */
  private instance: string;
  private closed = false;
  /** SVC-07: a count of the documents this store has adopted (each change, each reload): what the ladder's order is cached against. */
  private rev = 0;

  protected constructor(
    /** The database file (`services.sqlite`). */
    readonly file: string,
    data: ServiceData,
    options: StoreOptions,
    generation: number,
    instance: string,
    /** OWNER-QUEUE 25: the ladder's four-human cutoff (`LADDER_FOUR_FROM_META`), as the open read it; it never moves. */
    private readonly ladderFourFrom: number,
    /** The SHA-256 of the `services.json` this open imported, or null when it imported nothing (main.ts logs it). */
    readonly importedFrom: string | null = null,
  ) {
    this.data = adoptFrozen(data, this.kind.own);
    this.now = options.now ?? Date.now;
    this.beforeCommit = options.beforeCommit;
    this.generation = generation;
    this.instance = instance;
  }

  /**
   * Opens the store in `dir` (made if missing). A database without a schema yet (none, or an import a crash cut short)
   * is made in one transaction -- from `services.json` when there is one (read and validated before any file is made;
   * left as it is), else empty. An older schema is migrated forward, a newer one refused; the rows are validated whole.
   */
  static open(dir: string, options: StoreOptions = {}): ServiceStore {
    sqlite();
    const kind = this.kind;
    const file = join(dir, SERVICE_DB_FILE);
    refuseOlder(dir, kind);
    refuseForeign(file, kind);
    mkdirSync(dir, { recursive: true });
    const json = join(dir, SERVICE_STORE_FILE);
    const now = options.now ?? Date.now;
    // A legacy document is read before the database is made, so a damaged one leaves no database behind.
    let legacy: { data: ServiceData; sha: string } | null = null;
    const readLegacy = (): { data: ServiceData; sha: string } | null => {
      if (!existsSync(json)) return null;
      const text = readFileSync(json, 'utf8');
      return { data: parseData(text, kind.own, ratedInLedger(dir)), sha: sha256(text) };
    };
    if (!existsSync(file)) legacy = readLegacy();
    narrowDbFile(file);
    const db = connect(file);
    // SA-11b's review: the mode the WAL pragma left -- a filesystem without shared memory keeps another; logged, not refused
    try {
      const refused = walRefusal(String((db.prepare('PRAGMA journal_mode').get() as { journal_mode: unknown }).journal_mode), file);
      if (refused) storeLog(refused);
    } catch { /* the open's own reads below report a database that cannot be read */ }
    try {
      let importedFrom: string | null = null;
      let imported: ResultsLineFile[] = [];                             // SA-11c: the results files read in, moved after the commit
      let backfilled: number | null = null;                             // WM-3: the matches given a region at the 10 -> 11 migration
      let cutWritten = false;                                           // OWNER-QUEUE 25: whether this open recorded the cutoff
      const fresh = !hasSchema(db);
      if (fresh && legacy === null) legacy = readLegacy();
      transaction(db, () => {
        if (!hasSchema(db)) {
          const stamp = Math.floor(now());
          migrate(db, 0, stamp, kind);
          imported = importResultsFiles(db, dir);                         // SA-11c: files beside a store made now
          writeDiff(db, EMPTY, legacy?.data ?? emptyData(), kind.own);
          setMeta(db, 'generation', '1');
          setMeta(db, 'instance', randomUUID());
          if (options.recordLadderFourFrom === true) cutWritten = recordLadderFourFrom(db, stamp);   // OWNER-QUEUE 25: central's start only
          if (legacy) {
            setMeta(db, 'imported_sha256', legacy.sha);
            setMeta(db, 'imported_at', String(stamp));
            importedFrom = legacy.sha;
          }
          return;
        }
        const version = schemaVersion(db);
        if (foreignTo(kind, version)) throw foreignVersion(kind, version);      // seen here only where the look could not read it
        if (version > kind.latest) throw new StoreError('corrupt', `schema ${version}, newer than ${kind.latest}: refused, never migrated silently`);
        // SVC-07: a version 1 store (schema 1 or 2) is backed up as it stands before schema 3 migrates it (research 155
        // §4.2); the backup is written inside the open's write lock, so a failed write migrates nothing.
        if (version < 3) writeBackup(join(dir, MIGRATION_BACKUP_FILE), 1, toVersion1(validateData(loadData(db, kind.own), kind.own)), kind);
        // SVC-23a: a version 2 store (schema 3) likewise, at version 2, before schema 4 migrates it (research 264 §3).
        else if (version < 4) writeBackup(join(dir, MIGRATION_BACKUP_V2_FILE), 2, toVersion2(validateData(loadData(db, kind.own), kind.own)), kind);
        // SVC-03a: a version 3 store (schema 4) likewise, at version 3, before schema 5 migrates it (research 132 §8).
        else if (version < 5) writeBackup(join(dir, MIGRATION_BACKUP_V3_FILE), 3, toVersion3(validateData(loadData(db, kind.own), kind.own)), kind);
        // SVC-16: a version 4 store (schema 5) likewise, at version 4, before schema 6 migrates it (research 268 §2.5).
        else if (version < 6) writeBackup(join(dir, MIGRATION_BACKUP_V4_FILE), 4, toVersion4(validateData(loadData(db, kind.own), kind.own)), kind);
        // SA-11c: a schema 6 store likewise, at version 5 (the document unchanged), before schema 7 takes the results' lines.
        else if (version < 7) writeBackup(join(dir, MIGRATION_BACKUP_V5_FILE), 5, validateData(loadData(db, kind.own), kind.own), kind);
        if (version < kind.latest) migrate(db, version, Math.floor(now()), kind);
        // SVC-23a: schema 4's flag from the ledger beside the store, or the account's last entry (`migrateDocument`'s rule).
        if (version < 4) {
          const rated = ratedInLedger(dir);
          const set = db.prepare('UPDATE accounts SET rated_once = 1 WHERE id = ?');
          for (const r of db.prepare('SELECT id, last_audit FROM accounts').all() as { id: number; last_audit: string | null }[]) {
            let last: unknown = null;
            try { last = r.last_audit === null ? null : JSON.parse(r.last_audit); } catch { /* not JSON: the whole-document read refuses it below */ }
            if (rated.has(Number(r.id)) || ratesAbove0(last)) set.run(r.id);
          }
        }
        // SA-11c: the results' files read in last, after the migrations that read the ledger file (`ratedInLedger`)
        if (version < 7) imported = importResultsFiles(db, dir);
        // WM-3: schema 11's region on each match, from the hosts file beside the store, once
        if (version < 11) backfilled = backfillMatchRegions(db, dir);
        if (readInstance(db) === '') setMeta(db, 'instance', randomUUID());
        if (options.recordLadderFourFrom === true) cutWritten = recordLadderFourFrom(db, Math.floor(now()));   // OWNER-QUEUE 25: central's first start's, never moved
      });
      if (imported.length > 0) moveImportedFiles(dir, imported, Math.floor(now()));
      else moveLeftoverFiles(dir, Math.floor(now()));                    // the review's finding 1
      if (backfilled !== null) storeLog({ level: 'info', msg: 'matches given their host\'s region (schema 11)', matches: backfilled });
      const { data, generation, instance } = loadValid(db, kind.own);
      const ladderFourFrom = readLadderFourFrom(db) ?? LADDER_FOUR_UNRECORDED;   // recorded above when central's start asked
      // OWNER-QUEUE 25: one line at central's start, so the owner reads the recorded cutoff in the journal after the deploy
      if (options.recordLadderFourFrom === true) storeLog({ level: 'info', msg: "the ladder's four-human cutoff (OWNER-QUEUE 25): matches started from it count with four", ladderFourFrom: new Date(ladderFourFrom).toISOString(), ladderFourFromMs: ladderFourFrom, recorded: cutWritten ? 'now' : 'found' });
      return new this(file, data, options, generation, instance, ladderFourFrom, importedFrom);
    } catch (e) {
      throw mapSqlite(e, 'corrupt');
    } finally {
      db.close();
    }
  }

  /**
   * Replaces the store in `dir` with a backup's, after checking its format line, its body's SHA-256 and the body
   * whole; a refused backup leaves the database untouched. Every record row is replaced in one transaction (the
   * database made if missing; the loadouts too, which the backup carries on its accounts);
   * `services.json` is never written. Returns the restored store.
   *
   * Offline: stop the match server, restore, start it again. A store still open on `dir` (in this process or another)
   * refuses its next change with `stale` rather than write its old data over the restored rows.
   *
   * SVC-23g (research 264 §5.6, §7): when `dir` holds an audit ledger, the restore's marker (`RestoreLine`: its time, the
   * new instance, each restored account's mark) is written as owed in the same transaction as the rows, and appended to
   * the ledger after the commit (`settleRestores`); a crash between the two leaves it owed, and the next open's
   * reconciliation appends it. A directory without a ledger gets none: no line before it to pass by.
   */
  static restore(backupPath: string, dir: string, options: StoreOptions = {}): ServiceStore {
    const text = readFileSync(backupPath, 'utf8');
    const cut = text.indexOf('\n');
    const kind = this.kind;
    let head: { format?: unknown; v?: unknown; sha256?: unknown; server?: unknown } = {};
    try {
      head = cut < 0 ? {} : (JSON.parse(text.slice(0, cut)) as typeof head);
    } catch {
      head = {};
    }
    // SVC-07: a version 1 backup is migrated as it is read (`migrateDocument`), SVC-23a a version 2 one too (each flag
    // from the ledger in `dir`, beside the store it restores, its lines at or below the account's restored mark only: the
    // ledger can hold ratings made after the backup); SVC-03a a version 3 one too (each token the first of its own chain;
    // no ledger read: a version 3 body carries its flags); SVC-16 a version 4 one too (none pending); any other version
    // is refused.
    // PSYNC-2: a backup of another kind of server is refused before anything is written. One made before backups said their
    // server is this kind's own where the kind is that old, and the log says that it was taken so.
    const unsaid = head.server === undefined && kind.older;
    const foreign = head.format === kind.format ? head.server !== kind.server && !unsaid : /^s2u-[a-z]+-backup$/.test(String(head.format));
    if (foreign) throw new StoreError('corrupt', 'a backup of another kind of server: refused');
    if (head.format !== kind.format || (head.v !== 1 && head.v !== 2 && head.v !== 3 && head.v !== 4 && head.v !== SERVICE_STORE_VERSION)) throw new StoreError('corrupt', 'not a backup of this version');
    const body = text.slice(cut + 1);
    if (head.sha256 !== sha256(body)) throw new StoreError('corrupt', 'the backup\'s checksum does not match');
    const data = parseData(body, kind.own, head.v === 1 || head.v === 2 ? ratedInLedger(dir, restoredMarks(body)) : new Set());
    sqlite();
    const file = join(dir, SERVICE_DB_FILE);
    refuseOlder(dir, kind);
    refuseForeign(file, kind);
    if (unsaid) storeLog({ level: 'warn', msg: 'the backup does not say which kind of server it is from (older ones do not): taken as this server\'s own', backup: head.sha256 });
    mkdirSync(dir, { recursive: true });
    const now = options.now ?? Date.now;
    narrowDbFile(file);
    const instance = randomUUID();
    // SVC-23g: the marker, owed only beside a ledger (the server stopped: no line is written to it meanwhile).
    const marker: RestoreLine | null = ledgerHeldIn(dir)
      ? {
        kind: 'restore', at: Math.floor(now()), instance,
        marks: data.accounts.filter((a) => a.lastResult !== null).map((a) => ({ account: a.id, seq: a.lastResult!.seq })).sort((x, y) => x.account - y.account),
      }
      : null;
    const db = connect(file);
    let generation: number;
    let imported: ResultsLineFile[] = [];                                 // SA-11c: as `open`, the results files read in
    let keptCut: number | null = null;                                     // OWNER-QUEUE 25: the cutoff the meta table keeps
    try {
      // Children are emptied before their parents (RECORD_TABLES' order) and every reference checked before COMMIT.
      generation = transaction(db, () => {
        let generation = 1;
        if (!hasSchema(db)) {
          migrate(db, 0, Math.floor(now()), kind);
          imported = importResultsFiles(db, dir);
        } else {
          const version = schemaVersion(db);
          if (foreignTo(kind, version)) throw foreignVersion(kind, version);
          if (version > kind.latest) throw new StoreError('corrupt', `schema ${version}, newer than ${kind.latest}`);
          if (version < kind.latest) migrate(db, version, Math.floor(now()), kind);
          if (version < 7) imported = importResultsFiles(db, dir);
          if (version < 11) backfillMatchRegions(db, dir);               // WM-3: as `open`, the matches kept by a restore
          const row = db.prepare("SELECT value FROM meta WHERE key = 'generation'").get() as { value: string } | undefined;
          const g = Number(row?.value);
          generation = Number.isSafeInteger(g) && g >= 1 ? g + 1 : 1;
        }
        if (kind.asks && options.replace !== true && db.prepare('SELECT 1 FROM accounts LIMIT 1').get() !== undefined) {
          throw new StoreError('state', 'the store has accounts, and a restore replaces every one of them: refused (the option `replace` asks for it)');
        }
        kind.fits(db, data);
        // Codex C49 finding 5: a retired participant's scoring row (`retired_results`) is kept by the restore, so the marker
        // names its mark too -- else the ledger's replay (`stats/void.ts` `readLedger`) passes by its lines and a later
        // void omits it. A retired id is never in the backup (refused above), so no account is named twice.
        if (marker !== null) {
          const restored = new Set(data.accounts.map((a) => a.id));
          const rows = db.prepare('SELECT account_id, last_result FROM retired_results WHERE last_result IS NOT NULL').all() as { account_id: number; last_result: string }[];
          for (const r of rows) {
            const id = Number(r.account_id);
            const seq = (JSON.parse(String(r.last_result)) as { seq?: unknown }).seq;
            if (restored.has(id) || typeof seq !== 'number' || !Number.isSafeInteger(seq)) continue;
            marker.marks.push({ account: id, seq });
          }
          marker.marks.sort((x, y) => x.account - y.account);
        }
        for (const table of kind.tables) db.exec(`DELETE FROM ${table}`);
        // An id a kept row names is never handed out again: the restored counter raised past the highest one.
        const named = kind.named(db);
        if (data.next.account <= named) data.next.account = named + 1;
        writeDiff(db, EMPTY, data, kind.own);
        const broken = db.prepare('PRAGMA foreign_key_check').all();
        if (broken.length > 0) throw new StoreError('corrupt', `the restored rows break ${broken.length} references`);
        setMeta(db, 'generation', String(generation));
        setMeta(db, 'instance', instance);
        keptCut = readLadderFourFrom(db);                                 // OWNER-QUEUE 25: kept, never written here
        // SVC-23g: owed with the rows, after any an earlier restore left owed (a crash, no open since): in their order.
        if (marker !== null) setMeta(db, RESTORES_OWED_META, JSON.stringify([...readRestoresOwed(db), marker]));
        return generation;
      });
    } catch (e) {
      throw mapSqlite(e, 'corrupt');
    } finally {
      db.close();
    }
    if (imported.length > 0) moveImportedFiles(dir, imported, Math.floor(now()));
    else moveLeftoverFiles(dir, Math.floor(now()));                      // the review's finding 1
    options.afterRestoreCommit?.();
    // OWNER-QUEUE 25: the restore keeps the meta table, the cutoff with it; a database without one (made by this restore)
    // reads none (LADDER_FOUR_UNRECORDED) and records nothing -- central's next start records its own (deploy/README.md)
    const store = new this(file, data, options, generation, instance, keptCut ?? LADDER_FOUR_UNRECORDED);
    // The append after the commit. Should it fail (the disk, a busy database), the restore stands -- its rows committed --
    // and the marker stays owed (`pendingRestores`), appended by the next open; the operator is told now (SVC-23g's
    // review). Nothing here throws once the rows have committed: the owed count is read in its own try, null if that
    // read fails too, and the log itself is guarded.
    try {
      store.settleRestores();
    } catch (e) {
      let owed: number | null = null;
      try { owed = store.pendingRestores().length; } catch { /* the database unreadable now: the count unknown */ }
      try {
        options.log?.({ level: 'warn', msg: 'restore committed; its marker not appended to the audit ledger -- owed, the next open appends it', owed, error: String(e) });
      } catch { /* a logger that throws must not fail a committed restore */ }
    }
    return store;
  }

  /**
   * SVC-23g (research 264 §5.6, §7): the restore markers owed to the ledger -- written by a restore with its rows and not
   * yet appended (a crash after its commit) -- in the restores' order; none when nothing is owed. Read from the database.
   */
  pendingRestores(): RestoreLine[] {
    if (this.closed) throw new StoreError('state', 'the store is closed');
    if (!existsSync(this.file)) return [];
    const db = connect(this.file, CHANGE_BUSY_MS);
    try {
      return readRestoresOwed(db);
    } catch (e) {
      throw mapSqlite(e, 'corrupt');
    } finally {
      db.close();
    }
  }

  // --- the results' lines (SA-11c RESULTS-IN-THE-STORE, schema 7) ---

  /** SA-11c: a results file's lines as the store holds them, in the file's order (`RESULTS_LINE_FILES`). */
  resultsLines(file: string): string[] {
    if (!isResultsLineFile(file)) throw new StoreError('format', `not a results file: ${file}`);
    return this.sessionWrite((db) => (db.prepare('SELECT line FROM results_lines WHERE file = ? ORDER BY id').all(file) as { line: string }[]).map((r) => r.line));
  }

  /**
   * SA-11c: a results file's text as the file would hold it -- each line and its newline, in order; '' with none. The
   * file's own text byte for byte, but a torn last line, which gains its newline. One string: for a small file and the
   * tests; the operator's `ledger export` streams instead (`forEachResultsLineIn`, `cli/ledger.ts`).
   */
  exportResults(file: string): string {
    return this.resultsLines(file).map((l) => `${l}\n`).join('');
  }

  /**
   * OPS-INT1: the ban and audit reads' plain read path -- a connection of its own and a deferred (read) transaction, never
   * `BEGIN IMMEDIATE`, so a read answers while a backup or another writer holds the write lock: under WAL a
   * reader takes no lock a writer holds and reads the last commit (a DELETE-mode file, which SA-11b converts at the open,
   * waits only for a COMMIT, up to CHANGE_BUSY_MS). The connection sets no journal mode (the file's own; `connect`'s
   * pragma is a write's business), only the wait. Inside a results batch, the batch's connection, so a read sees the
   * batch's own writes. The instance is checked as a session write checks it: a database restored or recreated under
   * the store is refused `stale`.
   */
  protected banRead<T>(fn: (db: Db) => T): T {
    if (this.closed) throw new StoreError('state', 'the store is closed');
    if (this.batchDb) return this.sessionWrite(fn);
    if (!existsSync(this.file)) throw new StoreError('stale', 'the database is gone from under this store; reopen it');
    let db: Db;
    try {
      db = new (sqlite().DatabaseSync)(this.file);
    } catch (e) {
      throw mapSqlite(e, 'format');
    }
    try {
      db.exec(`PRAGMA busy_timeout = ${CHANGE_BUSY_MS}`);
      db.exec('BEGIN DEFERRED');
      try {
        if (!hasSchema(db) || readInstance(db) !== this.instance) throw new StoreError('stale', 'the database changed under this store; reopen it');
        return fn(db);
      } finally {
        try { db.exec('ROLLBACK'); } catch { /* the read transaction is already gone */ }
      }
    } catch (e) {
      throw mapSqlite(e, 'format');
    } finally {
      db.close();
    }
  }

  /** SA-26: the connection of the batch under way (`batch`), its writes' and reads' own; null outside one. */
  private batchDb: Db | null = null;
  /** SA-26's review F1: the batch under way lost its transaction (a whole-transaction rollback): it commits nothing. */
  private batchAborted = false;

  /**
   * SA-26 INTAKE-OFF-LOOP (the mid-lane review's 2.5; product track): a group commit -- every session write and read `fn`
   * makes (`sessionWrite`: the seen rows, the results' lines, the split rows) runs on one connection in one `BEGIN
   * IMMEDIATE` transaction, each as a savepoint, and the batch commits once: one fsync for all of them, and no connection
   * opened a call. A read inside sees the batch's own writes. A document change inside is refused (`commit`, `state`).
   * Nested: the outer batch's. A throw rolls the whole batch back (`stale` as a session write's when the database was
   * restored or recreated under the store).
   */
  batch<T>(fn: () => T): T {
    if (this.closed) throw new StoreError('state', 'the store is closed');
    if (this.batchDb) return fn();
    this.settleWrite();
    if (!existsSync(this.file)) throw new StoreError('stale', 'the database is gone from under this store; reopen it');
    const db = connect(this.file, CHANGE_BUSY_MS);
    try {
      return transaction(db, () => {
        if (!hasSchema(db) || readInstance(db) !== this.instance) throw new StoreError('stale', 'the database changed under this store; reopen it');
        this.batchDb = db;
        this.batchAborted = false;
        try {
          const out = fn();
          // the review's F1: a batch that lost its transaction answers as one that did not commit
          if (this.batchAborted || !db.isTransaction) throw new StoreError('state', 'the results batch was rolled back: nothing of it is written');
          return out;
        } finally {
          this.batchDb = null;
          this.batchAborted = false;
        }
      });
    } catch (e) {
      throw mapSqlite(e, 'format');
    } finally {
      db.close();
    }
  }

  /** SA-11c P2: a results file's lines with their ids (the journal's replay deletes each by its id), in order. */
  resultsRows(file: string): { id: number; line: string }[] {
    if (!isResultsLineFile(file)) throw new StoreError('format', `not a results file: ${file}`);
    return this.sessionWrite((db) => (db.prepare('SELECT id, line FROM results_lines WHERE file = ? ORDER BY id').all(file) as { id: number; line: string }[])
      .map((r) => ({ id: Number(r.id), line: r.line })));
  }

  /**
   * MS-4 (MS-2's review F5, the day fold's mount): a results file's lines with ids above `afterId`, in order -- an
   * advance reads only what is new (`WHERE id > ?` on the `(file, id)` index), never the whole table.
   */
  resultsRowsAfter(file: string, afterId: number): { id: number; line: string }[] {
    if (!isResultsLineFile(file)) throw new StoreError('format', `not a results file: ${file}`);
    return this.sessionWrite((db) => (db.prepare('SELECT id, line FROM results_lines WHERE file = ? AND id > ? ORDER BY id').all(file, afterId) as { id: number; line: string }[])
      .map((r) => ({ id: Number(r.id), line: r.line })));
  }

  // --- MS-4: the match rows (schema 9; product track, an adaptation) ---

  /**
   * One part's writes (`MatchRowsTx`), in one transaction outside the document (a session write's: the generation neither
   * checked nor moved): a throw in `fn` rolls back every write it made.
   */
  matchRows<T>(fn: (rows: MatchRowsTx) => T): T {
    return this.sessionWrite((db) => {
      const rows = new MatchRowsTx(db), out = fn(rows);
      for (const id of rows.touched) this.dropCountedWeapons(db, id, rows.counted.has(id));
      return out;
    });
  }

  /**
   * The results worker's join (MS.R4's `counted`): the row `match` names (its `room` the game id, the record's as text)
   * counted, its reason cleared; false when there is no row (the record may come later: its close reads the ledger).
   */
  markMatchCounted(match: MatchRowKey): boolean {
    return this.sessionWrite((db) => {
      const id = matchRowId(match), marked = db.prepare('UPDATE matches SET counted = 1, reason = NULL WHERE id = ?').run(id).changes > 0;
      this.dropCountedWeapons(db, id);
      return marked;
    });
  }

  /** A void's mark: the row `match` names uncounted, `reason 'void'`, its rows kept; false with none. */
  markMatchVoid(match: MatchRowKey): boolean {
    return this.sessionWrite((db) => {
      const id = matchRowId(match);
      this.dropCountedWeapons(db, id);
      return db.prepare("UPDATE matches SET counted = 0, reason = 'void' WHERE id = ?").run(id).changes > 0;
    });
  }

  /**
   * LCM-3 (the LIVE cards plan; product track, an adaptation): the open match row of a game -- `room` the game id as
   * text, open while `ended IS NULL` -- its id (`<room>-<serial>-<startedAt>`, `matchRowId`), the newest started when
   * more than one is open (an earlier one its close never reached); null with none. A reader: nothing written.
   */
  openMatchOf(room: string): string | null {
    // LCM-18a: a lookup on `matches_room` (`OPEN_MATCH_OF_SQL`)
    return this.sessionWrite((db) => (db.prepare(OPEN_MATCH_OF_SQL).get(room) as { id: string } | undefined)?.id ?? null);
  }

  /** A match's row, or null. */
  matchRow(id: string): MatchRow | null {
    return this.sessionWrite((db) => new MatchRowsTx(db).match(id));
  }

  /** A match's player rows, in the order they were made. */
  matchPlayers(id: string): MatchPlayerRow[] {
    return this.sessionWrite((db) => new MatchRowsTx(db).players(id));
  }

  /**
   * LATER 1893, widened (the main controller's word: "Batch the seats the same way"; product track, an adaptation):
   * `matchPlayers` for many matches in one read -- each id (once, in the order given) its seats as `matchPlayers` answers
   * them, row for row in the order they were made (`rowid`); an id with none, an empty list; no ids, nothing read.
   * `match_id IN (...)` at most 500 ids a statement, seeking the table's own primary key (`match_id, seat`): no index, no
   * schema change. The row mapping is `MatchRowsTx.players`' (one shape; `test/matchPlayersBatch.test.ts` holds them equal).
   */
  matchPlayersOf(ids: readonly string[]): Map<string, MatchPlayerRow[]> {
    const out = new Map<string, MatchPlayerRow[]>();
    for (const id of ids) if (!out.has(id)) out.set(id, []);
    if (out.size === 0) return out;
    const unique = [...out.keys()];
    return this.sessionWrite((db) => {
      for (let i = 0; i < unique.length; i += 500) {
        const chunk = unique.slice(i, i + 500);
        const rows = db.prepare(`SELECT * FROM match_players WHERE match_id IN (${chunk.map(() => '?').join(', ')}) ORDER BY rowid`)
          .all(...chunk) as Record<string, unknown>[];
        for (const r of rows) {
          const counts = Object.fromEntries(PLAYER_COLUMNS.map(([k, c]) => [k, Number(r[c])])) as unknown as MatchPlayerCounts;
          out.get(String(r['match_id']))!.push({
            seat: String(r['seat']), account: r['account'] === null ? null : Number(r['account']), name: String(r['name']), side: r['side'] === null ? null : Number(r['side']),
            joinedInProgress: Number(r['joined_in_progress']) === 1, ...counts, roundsWon: Number(r['rounds_won']), roundsLost: Number(r['rounds_lost']),
          });
        }
      }
      return out;
    });
  }

  /** A match's rounds, in order; WM-DATA task 4: `startTick` and `damageDropped` only where stored. */
  matchRounds(id: string): MatchRoundRow[] {
    return this.sessionWrite((db) => (db.prepare('SELECT round, winner, reason, ms, start_tick, damage_dropped FROM match_rounds WHERE match_id = ? ORDER BY round').all(id) as Record<string, unknown>[])
      .map((r) => ({
        round: Number(r['round']), winner: r['winner'] === null ? null : Number(r['winner']), reason: String(r['reason']), ms: Number(r['ms']),
        ...(r['start_tick'] === null ? {} : { startTick: Number(r['start_tick']) }), ...(r['damage_dropped'] === null ? {} : { damageDropped: Number(r['damage_dropped']) }),
      })));
  }

  /**
   * LATER 1893 (product track, an adaptation): `matchRounds` for many matches in one read -- each id (once, in the order
   * given) its rounds as `matchRounds` answers them, row for row and in round order; an id with none, an empty list; no
   * ids, nothing read. `match_id IN (...)` at most 500 ids a statement (SQLite's bound-variable limit), seeking the
   * table's own primary key (`match_id, round`): no index, no schema change. On the batch's connection when one is under
   * way (`sessionWrite`), as `matchRounds`.
   */
  matchRoundsOf(ids: readonly string[]): Map<string, MatchRoundRow[]> {
    const out = new Map<string, MatchRoundRow[]>();
    for (const id of ids) if (!out.has(id)) out.set(id, []);
    if (out.size === 0) return out;
    const unique = [...out.keys()];
    return this.sessionWrite((db) => {
      for (let i = 0; i < unique.length; i += 500) {
        const chunk = unique.slice(i, i + 500);
        const rows = db.prepare(`SELECT match_id, round, winner, reason, ms, start_tick, damage_dropped FROM match_rounds WHERE match_id IN (${chunk.map(() => '?').join(', ')}) ORDER BY match_id, round`)
          .all(...chunk) as Record<string, unknown>[];
        for (const r of rows) {
          out.get(String(r['match_id']))!.push({
            round: Number(r['round']), winner: r['winner'] === null ? null : Number(r['winner']), reason: String(r['reason']), ms: Number(r['ms']),
            ...(r['start_tick'] === null ? {} : { startTick: Number(r['start_tick']) }), ...(r['damage_dropped'] === null ? {} : { damageDropped: Number(r['damage_dropped']) }),
          });
        }
      }
      return out;
    });
  }

  /** WM-DATA task 4: a match's damage events, by round and seq -- read by the key's `match_id`, never a scan. */
  matchDamage(id: string): MatchDamageRow[] {
    return this.sessionWrite((db) => (db.prepare('SELECT round, seq, tick, attacker, victim, weapon, part, health FROM match_damage WHERE match_id = ? ORDER BY round, seq').all(id) as Record<string, unknown>[])
      .map((r) => ({
        round: Number(r['round']), seq: Number(r['seq']), tick: Number(r['tick']), attacker: r['attacker'] as string | null, victim: String(r['victim']),
        weapon: String(r['weapon']), part: Number(r['part']), health: Number(r['health']),
      })));
  }

  /** A match's events, by round and seq. */
  matchEvents(id: string): MatchEventRow[] {
    return this.sessionWrite((db) => (db.prepare('SELECT round, seq, tick, kind, actor, target, weapon, part, how FROM match_events WHERE match_id = ? ORDER BY round, seq').all(id) as Record<string, unknown>[])
      .map((r) => ({
        round: Number(r['round']), seq: Number(r['seq']), tick: Number(r['tick']), kind: String(r['kind']), actor: r['actor'] as string | null,
        target: r['target'] as string | null, weapon: r['weapon'] as string | null, part: r['part'] as string | null, how: r['how'] as string | null,
      })));
  }

  /**
   * The ladder's four-human cutoff (epoch ms; `LADDER_FOUR_FROM_META`, `ladderMinimum.ts`): the first start of central with
   * the release carrying it, recorded once in the meta table and kept for good (the owner's answer to OWNER-QUEUE 25,
   * 2026-11-21). Every reader of a stored match's minimum passes it on: `stats/results.ts` `excludedBy`,
   * `stats/matchRecords.ts` `matchReasonOf`, `stats/boards.ts` `boardMatchesOf`, and `accountRespawnKills`' SQL.
   */
  ladderFourFromMs(): number {
    return this.ladderFourFrom;
  }

  // --- MS-5: the public stats routes' readers (`statsApiHttp.ts`; product track, an adaptation; each bounded) ---
  // A match is history once it has ended (MS.R7); an open one is whereabouts and is never served: the readers of whole
  // matches below (`matchHistoryRow`, `matchesPage`, `accountMatchesPage`) and the weapons reader (`accountWeaponKills`)
  // answer only rows whose `ended` is set.

  /**
   * MS.R5: "Kills (Respawn)" -- the sum of the account's `match_players.kills` over its rows whose match has `reason
   * 'respawn'`, OT.R33's minimum of humans at the start (`players_at_start`, the intake's human count) by the match's start
   * (`ladderMinimum.ts` `ladderMinimumAt`: four from the store's recorded cutoff, `ladderFourFromMs`, five before -- not
   * retroactive, OWNER-QUEUE 25) and no `cpu:` seat.
   */
  accountRespawnKills(account: number): number {
    return this.sessionWrite((db) => Number((db.prepare(`SELECT coalesce(sum(p.kills), 0) AS k FROM match_players p JOIN matches m ON m.id = p.match_id
      WHERE p.account = ? AND m.reason = 'respawn'
      AND m.players_at_start >= CASE WHEN m.started_at >= ? THEN ? ELSE ? END
      AND NOT EXISTS (SELECT 1 FROM match_players c WHERE c.match_id = m.id AND c.seat LIKE 'cpu:%')`)
      .get(account, this.ladderFourFrom, LADDER_MIN_PLAYERS_AT_START, LADDER_MIN_PLAYERS_BEFORE_FOUR) as { k: number }).k));
  }

  /**
   * A match's row once it has ended, else null. A match is history once it has ended (MS.R7); an open one is whereabouts
   * and is never served: `/api/stats/match/<id>` answers an open match as an unknown id.
   */
  matchHistoryRow(id: string): MatchRow | null {
    const m = this.matchRow(id);
    return m && m.ended !== null ? m : null;
  }

  /**
   * The ended matches newest first (`started_at`, then `id`, descending), at most `limit`, strictly after the cursor
   * `before` (the last row of the page before), each with its seats' count. A match is history once it has ended
   * (MS.R7); an open one is whereabouts and is never served. LCM-17: `listed` (the matches route) the list's own
   * statements, which since LATER 1796 hold every ended match as the boards' scan does (its privacy filter withdrawn).
   */
  matchesPage(limit: number, before: { startedAt: number; id: string } | null, o: { listed?: boolean } = {}): (MatchRow & { players: number })[] {
    // the batch review's F3: the cursor's own statement, which seeks (`MATCHES_PAGE_BEFORE_SQL`)
    const [first, next] = o.listed ? [MATCHES_PAGE_SQL, MATCHES_PAGE_BEFORE_SQL] : [MATCHES_ENDED_SQL, MATCHES_ENDED_BEFORE_SQL];
    return this.sessionWrite((db) => ((before === null ? db.prepare(first).all(limit) : db.prepare(next).all(before.startedAt, before.id, limit)) as
      Record<string, unknown>[]).map((r) => ({ ...matchRowOf(r), players: Number(r['players']) })));
  }

  /**
   * LCM-7: the match history channel's matches (`MATCH_HISTORY_SQL`), oldest first by their close (LCM-18a: central's
   * close number, `MATCH_CLOSE_SEQ_ADAPTATION`, never a host's `ended_at`), at most `limit`, strictly after the cursor
   * `after` (the last one listed's number). Only a match that ended `complete`, not an FF lobby's (`ff_lobby`), whose open
   * came (`map`), with at least one seat holding an account -- LATER 1796: a password game's too. An open match is never
   * listed (MS.R7).
   */
  matchHistoryAfter(after: { seq: number } | null, limit: number): MatchRow[] {
    return this.sessionWrite((db) => (db.prepare(MATCH_HISTORY_SQL).all(after?.seq ?? 0, limit) as Record<string, unknown>[]).map(matchRowOf));
  }

  /** LCM-18a: the newest match the history lists (`MATCH_HISTORY_LATEST_SQL`), one indexed read; null with none. */
  matchHistoryLatest(): MatchRow | null {
    return this.sessionWrite((db) => {
      const r = db.prepare(MATCH_HISTORY_LATEST_SQL).get() as Record<string, unknown> | undefined;
      return r ? matchRowOf(r) : null;
    });
  }

  /**
   * The account's rows of ended matches newest first, each with its match, at most `limit`, strictly after the cursor
   * `before`. A match is history once it has ended (MS.R7); an open one is whereabouts and is never served. LCM-17: as the
   * match route serves -- LATER 1796: every ended match, whatever its privacy.
   */
  accountMatchesPage(account: number, limit: number, before: { startedAt: number; id: string } | null): { match: MatchRow; player: MatchPlayerRow }[] {
    // the batch review's F3: the cursor's own statement (`ACCOUNT_MATCHES_PAGE_BEFORE_SQL`)
    return this.sessionWrite((db) => ((before === null ? db.prepare(ACCOUNT_MATCHES_PAGE_SQL).all(account, limit)
      : db.prepare(ACCOUNT_MATCHES_PAGE_BEFORE_SQL).all(account, before.startedAt, before.id, limit)) as Record<string, unknown>[]).map((r) => {
      const match = matchRowOf(r);
      return { match, player: new MatchRowsTx(db).player(match.id, String(r['p_seat']))! };
    }));
  }

  /** LCM-12: the account's newest `limit` ended matches (`accountMatchesPage`'s) counted per map and variant (`ACCOUNT_MAP_COUNTS_SQL`). */
  accountMapCounts(account: number, limit: number): { map: string; variant: unknown; matches: number }[] {
    return this.sessionWrite((db) => (db.prepare(ACCOUNT_MAP_COUNTS_SQL).all(account, limit) as Record<string, unknown>[])
      .map((r) => ({ map: String(r['map']), variant: r['variant'], matches: Number(r['matches']) })));
  }

  /**
   * The account's kill events by weapon, counted and uncounted matches apart: `kills` the events it made on another seat
   * that were not team kills, `headShots` those of them whose part is `head`, `teamKills` its `teamkill` events.
   * `ACCOUNT_WEAPON_KILLS_SQL`: read from the account's `match_players` rows, never a scan of `match_events`.
   */
  accountWeaponKills(account: number): WeaponKills[] {
    return this.sessionWrite((db) => (db.prepare(ACCOUNT_WEAPON_KILLS_SQL).all(account) as Record<string, unknown>[])
      .map((r) => ({ weapon: String(r['weapon']), counted: Number(r['counted']) === 1, kills: Number(r['kills']), headShots: Number(r['head_shots']), teamKills: Number(r['team_kills']) })));
  }

  /** `countedWeaponKills`, by account, the one read longest ago first. */
  private readonly countedWeapons = new Map<number, { at: number; rows: readonly WeaponKills[] }>();

  /**
   * `accountWeaponKills` of the counted matches alone, kept (`COUNTED_WEAPONS_KEPT_ADAPTATION`): every write of this store
   * that changes a counted match drops its players' (`dropCountedWeapons`), so the next ask reads them again. The read and
   * the keeping are one step on the thread: no write comes between them, and two who ask at once share the one read.
   */
  countedWeaponKills(account: number): readonly WeaponKills[] {
    const at = this.now(), had = this.countedWeapons.get(account);
    if (had && at >= had.at && at - had.at < COUNTED_WEAPONS_KEPT_ADAPTATION.ms) return had.rows;
    const rows = this.accountWeaponKills(account).filter((w) => w.counted);
    this.countedWeapons.delete(account);
    this.countedWeapons.set(account, { at, rows });
    if (this.countedWeapons.size > COUNTED_WEAPONS_KEPT_ADAPTATION.accounts) this.countedWeapons.delete(this.countedWeapons.keys().next().value!);
    return rows;
  }

  /** The kept kills of a match's players let go, if it counts, or `counted` before this write; any other's are in none. */
  private dropCountedWeapons(db: Db, id: string, counted = false): void {
    for (const r of db.prepare('SELECT p.account FROM matches m JOIN match_players p ON p.match_id = m.id WHERE m.id = ?1 AND (m.counted = 1 OR ?2) AND p.account IS NOT NULL').all(id, counted ? 1 : 0) as { account: number }[]) {
      this.countedWeapons.delete(Number(r.account));
    }
  }

  /** CRT: the leaderboard's `weaponSince` (`BOARD_WEAPON_SINCE_SQL`), or null with no counted weapon kill. */
  boardWeaponSince(): number | null {
    return this.sessionWrite((db) => {
      const r = db.prepare(BOARD_WEAPON_SINCE_SQL).get() as Record<string, unknown> | undefined;
      return r ? Number(r['first_at']) : null;
    });
  }

  /**
   * LCM-LB: every account's kills by weapon over the counted ended matches ending at or after `fromMs`
   * (`BOARD_WEAPON_KILLS_SQL`) -- the leaderboard's weapon filter (`stats/boards.ts`); `firstAt` the group's first match start.
   */
  boardWeaponKills(fromMs: number): { account: number; weapon: string; kills: number; headShots: number; firstAt: number }[] {
    return this.sessionWrite((db) => (db.prepare(BOARD_WEAPON_KILLS_SQL).all(fromMs) as Record<string, unknown>[])
      .map((r) => ({ account: Number(r['account']), weapon: String(r['weapon']), kills: Number(r['kills']), headShots: Number(r['head_shots']), firstAt: Number(r['first_at']) })));
  }

  /**
   * LATER 879: the weapon kills of the next `limit` matches closed after the close number `after` (0 from the start), and
   * the last one's number (null: no match after them) -- `boardWeaponKills` over all time, a slice at a time.
   */
  boardWeaponKillsSlice(after: number, limit: number): { rows: { account: number; weapon: string; kills: number; headShots: number; firstAt: number }[]; next: number | null } {
    return this.sessionWrite((db) => {
      const seqs = (db.prepare('SELECT closed_seq FROM matches WHERE closed_seq > ?1 ORDER BY closed_seq LIMIT ?2').all(after, limit) as Record<string, unknown>[]).map((r) => Number(r['closed_seq']));
      const last = seqs[seqs.length - 1];
      if (last === undefined) return { rows: [], next: null };
      const rows = (db.prepare(BOARD_WEAPON_KILLS_RANGE_SQL).all(after, last) as Record<string, unknown>[])
        .map((r) => ({ account: Number(r['account']), weapon: String(r['weapon']), kills: Number(r['kills']), headShots: Number(r['head_shots']), firstAt: Number(r['first_at']) }));
      return { rows, next: seqs.length < limit ? null : last };
    });
  }

  /**
   * A host's replay persisted (the `replay` control message's row, schema 9's `replays`, keyed `(host, id)`, its times as
   * ms) and joined: the match of its game (`game/<MAP>/<game id>`) whose start is within `toleranceMs` of the replay's,
   * nearest first, takes its id. Answers the match joined, or null.
   */
  putReplay(row: ReplayRowIn, toleranceMs: number): string | null {
    const deleted = this.deletedNames();                                   // lane NAMES: read before the write's transaction
    return this.sessionWrite((db) => upsertReplay(db, row, toleranceMs, undefined, deleted));
  }

  /**
   * A host's inventory, whole (the MS-4 review's F3: its last part): its rows upserted and joined, and every row of the
   * host not among them deleted (its matches still name it), in one transaction. `[]` drops every row of the host (a revoke).
   */
  replaceHostReplays(host: string, rows: readonly ReplayRowIn[], toleranceMs: number): void {
    const deleted = this.deletedNames();                                   // lane NAMES: read before the write's transaction
    this.sessionWrite((db) => {
      const keep = new Set(rows.map((r) => r.id));
      const gone = (db.prepare('SELECT id FROM replays WHERE host = ?').all(host) as { id: string }[]).map((r) => r.id).filter((id) => !keep.has(id));
      // CEN-REPLAY-INVENTORY (product track, an adaptation): the drops, then the host's matches and
      // rows read once, after them -- what the per-row reads would have seen -- so no row costs a scan of `matches`
      deleteInventoryReplays(db, host, gone);
      const inv = readReplayInventory(db, host);
      for (const row of rows) upsertReplay(db, { ...row, host }, toleranceMs, inv, deleted);
    });
  }

  /** The replays a host's retention swept (`replayGone`): that host's rows deleted, the matches that named them unjoined. */
  dropReplays(host: string, ids: readonly string[]): void {
    if (ids.length === 0) return;
    this.sessionWrite((db) => deleteReplays(db, host, ids));
  }

  /** A host's persisted replay's row, or null. */
  replayRow(host: string, id: string): ReplayRowOut | null {
    return this.sessionWrite((db) => {
      const r = db.prepare(`SELECT ${REPLAY_COLUMNS} FROM replays WHERE host = ? AND id = ?`).get(host, id) as Record<string, unknown> | undefined;
      return r ? replayRowOf(r) : null;
    });
  }

  /** MS-6 (MS.R2): every host's persisted row of one replay id (the public fetch's candidates, `replay/http.ts`). */
  replaysWithId(id: string): ReplayRowOut[] {
    return this.sessionWrite((db) => (db.prepare(`SELECT ${REPLAY_COLUMNS} FROM replays WHERE id = ? ORDER BY host`).all(id) as Record<string, unknown>[]).map(replayRowOf));
  }

  /**
   * MS-6 (MS.R2): the public listing's persisted rows, newest first (`room` an exact room key, or any): with
   * `beforeStartedAt` (a cursor's time), every row started at that time and `limit` rows started before it -- the listing
   * orders and cuts the page itself, so a run of equal times is never split by the store; else the newest `limit`.
   */
  replaysNewest(o: { room: string | null; beforeStartedAt: number | null; limit: number }): ReplayRowOut[] {
    return this.sessionWrite((db) => {
      const where = o.room === null ? '' : 'room = ? AND ';
      const args = o.room === null ? [] : [o.room];
      const order = 'ORDER BY started_at DESC, ended_at DESC, id, host';
      if (o.beforeStartedAt === null) {
        return (db.prepare(`SELECT ${REPLAY_COLUMNS} FROM replays ${o.room === null ? '' : 'WHERE room = ?'} ${order} LIMIT ?`).all(...args, o.limit) as Record<string, unknown>[]).map(replayRowOf);
      }
      const at = db.prepare(`SELECT ${REPLAY_COLUMNS} FROM replays WHERE ${where}started_at = ? ${order}`).all(...args, o.beforeStartedAt) as Record<string, unknown>[];
      const older = db.prepare(`SELECT ${REPLAY_COLUMNS} FROM replays WHERE ${where}started_at < ? ${order} LIMIT ?`).all(...args, o.beforeStartedAt, o.limit) as Record<string, unknown>[];
      return [...at, ...older].map(replayRowOf);
    });
  }

  /**
   * The retention (MS.R6): the events of uncounted matches started before `before` deleted, their match and player rows
   * kept. WM-DATA task 4: the same matches' damage events (`match_damage`) swept with them, in the same
   * transaction; their round rows kept. Answers how many of each went.
   */
  pruneMatchEvents(before: number): { events: number; damage: number } {
    return this.sessionWrite((db) => {
      const old = '(SELECT id FROM matches WHERE counted = 0 AND started_at < ?)';
      return {
        events: Number(db.prepare(`DELETE FROM match_events WHERE match_id IN ${old}`).run(before).changes),
        damage: Number(db.prepare(`DELETE FROM match_damage WHERE match_id IN ${old}`).run(before).changes),
      };
    });
  }

  /**
   * SA-11c P2: one change of the results' lines and the seen rows beside them (`ResultsChange`), in one transaction
   * outside the document (as `noteHostResults`); answers the added lines' ids, one list an `add`.
   */
  changeResults(t: ResultsChange): number[][] {
    checkResultsChange(t);
    return this.sessionWrite((db) => writeResultsChange(db, t));
  }

  /** SA-11c: lines appended to a results file's, in one transaction; answers their ids, in order. */
  appendResultsLines(file: string, lines: readonly string[]): number[] {
    if (!isResultsLineFile(file)) throw new StoreError('format', `not a results file: ${file}`);
    if (lines.length === 0) return [];
    return this.sessionWrite((db) => insertResultsLines(db, file, lines));
  }

  /**
   * SVC-23g: each owed restore marker appended to the ledger beside the store, unless the ledger holds it already (the
   * same instance: a crash after the append and before the clear), then the owed list cleared -- idempotent, called by the
   * restore after its commit, by the results queue's open (`ResultsWorker.reconcile`) and by the void's CLI at its open.
   * Returns how many it appended. The clear is a meta write outside the document: the generation is neither checked nor
   * moved, the instance is (a store whose database was restored again under it writes nothing, `stale`).
   */
  settleRestores(): number {
    const owed = this.pendingRestores();
    if (owed.length === 0) return 0;
    // SA-11c P2: the markers into the store's ledger and the owed list cleared in one transaction
    return this.sessionWrite((db) => {
      const held = restoresInLedger(db);
      const lines = owed.filter((r) => !held.has(r.instance)).map((r) => JSON.stringify(r));
      insertResultsLines(db, RESULTS_AUDIT_FILE, lines);
      const now = readRestoresOwed(db);
      const rest = now.filter((r) => !owed.some((o) => o.instance === r.instance));
      if (rest.length === 0) db.prepare('DELETE FROM meta WHERE key = ?').run(RESTORES_OWED_META);
      else setMeta(db, RESTORES_OWED_META, JSON.stringify(rest));
      return lines.length;
    });
  }

  /**
   * Writes a backup of the store as it stands: a format line with the body's SHA-256, then the document as JSON (the
   * format of research 131 §5, portable and diffable; the loadouts on their accounts). For a copy of the database
   * itself, `sqlite3 services.sqlite ".backup <path>"` or a copy with the server stopped (deploy/README.md).
   */
  backup(path: string): string {
    return writeBackup(path, SERVICE_STORE_VERSION, this.data, this.kind);
  }

  /** SVC-07: how many documents this store has adopted -- moved by every change and every `reload` (the ladder's cache key). */
  get revision(): number {
    return this.rev;
  }

  /**
   * SVC-07 (research 155 §4.2, "a commit that throws"): the database re-read in place after another writer moved it (a
   * change answered `stale`): its rows validated whole and adopted, its generation and instance taken, so every service
   * holding this store sees them. A database of another schema is refused (`corrupt`): reopen the server for a migration.
   */
  reload(): void {
    if (this.closed) throw new StoreError('state', 'the store is closed');
    this.settleWrite();                                          // LOAD-TEST READINESS (c): the change in flight first
    if (!existsSync(this.file)) throw new StoreError('stale', 'the database is gone from under this store; reopen it');
    const db = connect(this.file);
    try {
      if (!hasSchema(db) || schemaVersion(db) !== this.kind.latest) throw new StoreError('corrupt', 'the database is not of this schema: reopen the server');
      const { data, generation, instance } = loadValid(db, this.kind.own);
      this.data = adoptFrozen(data, this.kind.own);
      this.generation = generation;
      this.instance = instance;
      this.rev++;
      this.countedWeapons.clear();
    } catch (e) {
      throw mapSqlite(e, 'corrupt');
    } finally {
      db.close();
    }
  }

  /**
   * Ends this store's use: a later change is refused (`state`); reads still answer. The store holds no connection
   * between changes, so nothing is released yet -- the place for ONL-17's long-lived handle, if one comes.
   */
  close(): void {
    try {
      this.settleWrite();                                        // LOAD-TEST READINESS (c): a change in flight lands first
    } catch (e) {
      // One still at its COMMIT is taken by its own caller when it answers; the close does not wait for it.
      if (!(e instanceof StoreError && e.code === 'busy')) throw e;
    }
    this.closed = true;
  }

  /** A deep copy of the whole document. */
  snapshot(): ServiceData {
    return structuredClone(this.data);
  }

  // --- reads (copies; a caller never holds the store's own records) ---

  account(id: number): AccountRecord | null {
    const a = this.data.accounts.find((x) => x.id === id);
    return a ? structuredClone(a) : null;
  }

  /** Whether the account is there: `account` without its copy of the record. */
  hasAccount(id: number): boolean {
    return this.data.accounts.some((a) => a.id === id);
  }

  accountByName(name: string): AccountRecord | null {
    const key = nameKey(name);
    const a = this.data.accounts.find((x) => nameKey(x.name) === key);
    return a ? structuredClone(a) : null;
  }

  /**
   * NAMES-MIDDLE (product track): whether any account's name passes `test` -- the create's lookalike scan
   * (`accounts.ts` `lookalikeHeld`, NAME_LOOKALIKE_FOLD_ADAPTATION). A read of the names only; no key is stored for it.
   */
  anyAccountName(test: (name: string) => boolean): boolean {
    return this.data.accounts.some((a) => test(a.name));
  }

  /**
   * E4 part 2 (product track, an operations adaptation, no original): the accounts whose name key (`nameKey`, as
   * `accountByName`) starts with the part, then those that contain it, then -- for a part of 4+ characters -- those that
   * start with the part less its last character (a mistyped last letter); each group by key
   * then id, at most `cap` in all. A row is ONLY id, name and created -- never the record, which carries the hash and tokens.
   */
  accountsMatching(part: string, cap: number): { id: number; name: string; created: number }[] {
    const key = nameKey(part.trim());   // the review's F2: a stray space around the part still finds the name
    if (key === '' || !(cap >= 1)) return [];
    const near = key.length >= 4 ? key.slice(0, -1) : null;
    const tiers: { k: string; id: number; name: string; created: number }[][] = [[], [], []];
    for (const a of this.data.accounts) {
      const k = nameKey(a.name);
      const tier = k.startsWith(key) ? 0 : k.includes(key) ? 1 : near !== null && k.startsWith(near) ? 2 : -1;
      if (tier >= 0) tiers[tier]!.push({ k, id: a.id, name: a.name, created: a.created });
    }
    return tiers.flatMap((t) => t.sort((x, y) => (x.k < y.k ? -1 : x.k > y.k ? 1 : x.id - y.id)))
      .slice(0, Math.floor(cap)).map((r) => ({ id: r.id, name: r.name, created: r.created }));
  }

  /**
   * Product adaptation. A seat can disappear between enqueue and replay, or before a later void.
   * Only the scoring path can consult this record. It carries no name, credentials or owner and
   * never participates in account lookups or ladder enumeration. The normal ledger holds the audit.
   */
  resultRecord(id: number): { stats: Uint8Array; lastResult: ResultMark | null; ratedOnce: boolean } {
    const live = this.data.accounts.find((a) => a.id === id);
    if (live) return { stats: blobOf(live.stats), lastResult: structuredClone(live.lastResult), ratedOnce: live.ratedOnce };
    const row = this.banRead((db) => db.prepare('SELECT stats,last_result,rated_once FROM retired_results WHERE account_id=?').get(id));
    if (!row) throw new StoreError('not-found', `account ${id}`);
    return { stats: new Uint8Array(row.stats as Uint8Array), ratedOnce: row.rated_once === 1,
      lastResult: row.last_result === null ? null : JSON.parse(String(row.last_result)) as ResultMark };
  }

  accountStats(id: number): Uint8Array {
    return new Uint8Array(Buffer.from(this.find(this.data, id).stats, 'base64'));
  }

  /**
   * SVC-13: every account's id, name and stats blob, by id -- what the ladder's board is built from (`ladder.ts`); SVC-23a:
   * with its rated-once flag, the board's entry (`onLadder`).
   */
  accountsStats(): { id: number; name: string; stats: Uint8Array; ratedOnce: boolean }[] {
    return this.data.accounts
      .map((a) => ({ id: a.id, name: a.name, stats: new Uint8Array(Buffer.from(a.stats, 'base64')), ratedOnce: a.ratedOnce }))
      .sort((x, y) => x.id - y.id);
  }

  /** SVC-23a: every void's record, in the order made (copies). */
  voids(): VoidRecord[] {
    return structuredClone([...this.data.voids]);
  }

  /** SVC-07: every account holding a mark, by id, with its mark and its last audit entry (the ledger's reconciliation at open). */
  accountsResults(): { id: number; lastResult: ResultMark; lastAudit: AuditEntry }[] {
    return this.data.accounts
      .filter((a) => a.lastResult !== null && a.lastAudit !== null)
      .map((a) => ({ id: a.id, lastResult: structuredClone(a.lastResult!), lastAudit: structuredClone(a.lastAudit!) }))
      .sort((x, y) => x.id - y.id);
  }

  clan(id: number): ClanRecord | null {
    const c = this.data.clans.find((x) => x.id === id);
    return c ? structuredClone(c) : null;
  }

  /**
   * CLAN-BOARD-SERVER (research 310 §6 item 2): every clan's id, name, members and disbanded flag, by id -- what the clans'
   * board is built from (`ladder.ts`, `LadderService.clanBoard`), as `accountsStats` is the players' board's read. Copies.
   */
  clansList(): { id: number; name: string; memberIds: number[]; disbanded: boolean }[] {
    return this.data.clans
      .map((c) => ({ id: c.id, name: c.name, memberIds: [...c.memberIds], disbanded: c.disbanded }))
      .sort((x, y) => x.id - y.id);
  }

  /** The standing clan of that name; a disbanded clan's name is free. */
  clanByName(name: string): ClanRecord | null {
    const key = nameKey(name);
    const c = this.data.clans.find((x) => !x.disbanded && nameKey(x.name) === key);
    return c ? structuredClone(c) : null;
  }

  clanStats(id: number): Uint8Array {
    return new Uint8Array(Buffer.from(this.findClan(this.data, id).stats, 'base64'));
  }

  /** SVC-09: every invitation to the account, any clan (a disbanded one's too) and any status, with its clan, in the store's order. */
  clanInvitationsTo(accountId: number): { clanId: number; invitation: ClanInvitation }[] {
    return this.data.clans.flatMap((c) => c.invitations.filter((i) => i.targetId === accountId).map((i) => ({ clanId: c.id, invitation: structuredClone(i) })));
  }

  /** SVC-16: how many accounts hold a request from `fromId` waiting for their answer (the outstanding cap's count, `friends.ts`). */
  friendRequestsFrom(fromId: number): number {
    return this.data.accounts.reduce((n, a) => n + (a.friendRequests.some((r) => r.from === fromId) ? 1 : 0), 0);
  }

  /** SVC-24: the account's ARMORY records, mission by mission (none for an unknown account). */
  loadouts(id: number): LoadoutRecord[] {
    return structuredClone(this.data.accounts.find((x) => x.id === id)?.loadouts ?? []);
  }

  /** SVC-24: one side's record of a mission (`FUN_002fb470`: the mission compared case-insensitively), or null. */
  loadout(id: number, mission: string, side: LoadoutSide): LoadoutProfile | null {
    const key = mission.toUpperCase();
    const r = this.data.accounts.find((x) => x.id === id)?.loadouts?.find((l) => l.mission.toUpperCase() === key);
    return r?.[side] ? structuredClone(r[side]) : null;
  }

  rememberTokenOwner(tokenHash: string): AccountRecord | null {
    const a = this.data.accounts.find((x) => x.tokens.some((t) => t.hash === tokenHash));
    return a ? structuredClone(a) : null;
  }


  // --- lane NAMES: a deleted profile's name (`deletedNames.ts`; a service adaptation) ---

  private deleted = 0;

  /** An account was deleted, its name held: the holds and the deletions are read again. */
  protected nameDeleted(): void {
    this.namesRead = null;
    this.deleted += 1;
  }

  /** The accounts deleted from this store, in the order of their deletions: what `names` hides. An edition that deletes accounts answers it from its own rows. */
  protected deletedRows(_db: Db): readonly { id: number; name: string; ended: number }[] { return []; }

  /** LATER 3126: how many profiles this store has deleted since it was opened -- moved by a deletion alone, so a reader that keeps names knows when to drop them. */
  get deletions(): number {
    return this.deleted;
  }

  /**
   * The live holds (the name's `nameKey` -> the hold's end, from `meta`) and the deleted accounts (id -> the replay rule's
   * exact name forms and the deletion's time, from the edition's `deletedRows`, in the order of the deletions) --
   * read once, and again after a deletion or a prune drops them.
   */
  private namesRead: { holds: Map<string, number>; deleted: Map<number, DeletedName> } | null = null;

  private names(): { holds: Map<string, number>; deleted: Map<number, DeletedName> } {
    if (this.namesRead === null) {
      this.namesRead = this.banRead((db) => {
        const holds = new Map<string, number>();
        for (const r of db.prepare('SELECT key, value FROM meta WHERE key >= ? AND key < ?').all(NAME_HOLD_META, NAME_HOLD_META_END) as { key: string; value: string }[]) {
          holds.set(r.key.slice(NAME_HOLD_META.length), Number(r.value));
        }
        const deleted = new Map<number, DeletedName>();
        for (const r of this.deletedRows(db)) {
          if (!deleted.has(r.id)) deleted.set(r.id, { id: r.id, names: deletedNameForms(r.name), at: r.ended });
        }
        return { holds, deleted };
      });
    }
    return this.namesRead;
  }

  /**
   * `DELETED_NAME_HOLD_MS_ADAPTATION`: whether a new account or a guest may not take `name` at `now` -- a live hold's name
   * under the store's key (`nameKey`) or the lookalike fold (`nameLookalikeKey`, as a live name is guarded at create).
   */
  nameHeld(name: string, now: number): boolean {
    const holds = this.names().holds;
    if (holds.size === 0) return false;
    const key = nameKey(name);
    const look = nameLookalikeKey(name);
    for (const [held, until] of holds) if (until > now && (held === key || nameLookalikeKey(held) === look)) return true;
    return false;
  }

  /** The deleted accounts as the replay rule reads them (`relabelDeletedPlayers`), in the order of their deletions. */
  deletedNames(): readonly DeletedName[] {
    return [...this.names().deleted.values()];
  }

  /** Whether `id` was a passwordless profile's account whose removal finished (the match route's `deleted` seat). */
  isDeletedAccount(id: number): boolean {
    return this.names().deleted.has(id);
  }

  /**
   * A replay's players as central serves them (`relabelDeletedPlayers`, `DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`): `accounts`
   * the replay's seats' account ids (a map room's none); `startedAt` in ms, null when not known.
   */
  relabelReplayPlayers<P extends { name: string }>(players: readonly P[], startedAt: number | null, accounts: readonly number[]): readonly P[] {
    const deleted = this.names().deleted;
    if (deleted.size === 0 || !accounts.some((a) => deleted.has(a))) return players;
    return relabelDeletedPlayers(players, startedAt, [...deleted.values()], accounts);
  }

  /**
   * `DELETED_STORED_REPLAY_WITHHELD_ADAPTATION` (the second reader's finding A): whether central's stored copy of a GAME
   * room's replay still carries, exactly, a name of an account deleted after the replay started -- a row the deletion could
   * not attribute (central's copy keeps no `accounts`, and no match names the replay), so neither relabelled nor known to
   * be that account's. The public listing and entry withhold such a row (`replay/http.ts`). A map room's never.
   */
  storedReplayWithheld(row: { room: string; startedAt: number; players: unknown }): boolean {
    const deleted = this.names().deleted;
    if (deleted.size === 0 || !row.room.startsWith('game/') || !Array.isArray(row.players)) return false;
    const names = new Set((row.players as unknown[]).map((p) => (typeof p === 'object' && p !== null ? (p as { name?: unknown }).name : undefined)).filter((n): n is string => typeof n === 'string'));
    for (const d of deleted.values()) if (row.startedAt < d.at && d.names.some((n) => names.has(n))) return true;
    return false;
  }

  /** The holds whose end is at or before `now` deleted (their `meta` rows): a write only when one is (the removals' sweep, each second). */
  pruneNameHolds(now: number): void {
    if (![...this.names().holds.values()].some((until) => until <= now)) return;
    this.sessionWrite((db) => { db.prepare('DELETE FROM meta WHERE key >= ? AND key < ? AND CAST(value AS INTEGER) <= ?').run(NAME_HOLD_META, NAME_HOLD_META_END, now); });
    this.namesRead = null;
  }

  // --- accounts ---

  createAccount(name: string, passwordHash: string): AccountRecord {
    return this.commit((d) => this.addAccount(d, name, passwordHash));
  }

  /** The new account in the draft (`createAccount`, `createAccountOffThread`). */
  protected addAccount(d: ServiceData, name: string, passwordHash: string): AccountRecord {
    field(name, WIDTHS.accountName, 'the account name');
    this.checkHash(passwordHash);
    if (d.accounts.some((a) => nameKey(a.name) === nameKey(name))) throw new StoreError('taken', 'the account name');
    // Lane NAMES: a deleted profile's name is held (DELETED_NAME_HOLD_MS_ADAPTATION) -- here as well as at the service's
    // door, so a create that hashed while the deletion committed still finds it taken
    if (this.nameHeld(name, this.now())) throw new StoreError('taken', 'the account name');
    const a: AccountRecord = {
      id: d.next.account++, name, passwordHash, stats: zeroBlob(WIDTHS.accountStats), ladder: null,
      friends: [], ignored: [], clanId: null, tokens: [], created: this.now(), lastResult: null, lastAudit: null, ratedOnce: false,
      friendRequests: [],
    };
    d.accounts.push(a);
    return a;
  }

  /** A new password hash drops every remember token of the account (R7 §7 item 5). */
  setPasswordHash(id: number, passwordHash: string): void {
    this.commit((d) => {
      this.checkHash(passwordHash);
      const a = this.need(d, id);
      a.passwordHash = passwordHash;
      a.tokens = [];
    });
  }

  /** AccountUpdateStats (Lobby 0x11): the 256-byte blob. */
  setAccountStats(id: number, stats: Uint8Array): void {
    this.commit((d) => { this.need(d, id).stats = blob(stats, WIDTHS.accountStats, 'the account stats'); });
  }

  /**
   * SVC-07 (research 155 §4.2, §4.4 (1)): one result applied -- each account's record (absent: as stored), its mark and
   * its last audit entry -- in one change, all or nothing. The store holds the records, not the rule: which results are
   * refused by a mark, and what a record becomes, are the results queue's (`stats/results.ts`).
   */
  applyResult(changes: readonly ResultChange[], lines?: ResultsChange): void {
    if (lines) checkResultsChange(lines);
    const retired: ResultChange[] = [];
    this.commit((d) => {
      for (const c of changes) {
        const a = this.mutableAccount(d, c.accountId);
        if (!a) { retired.push(c); continue; }
        if (c.stats !== undefined) a.stats = blob(c.stats, WIDTHS.accountStats, 'the account stats');
        a.lastResult = structuredClone(c.mark);
        a.lastAudit = structuredClone(c.audit);
        if (c.rated === true) a.ratedOnce = true;        // SVC-23a: one-way -- no result's change clears it
      }
      // SA-11c P2: the result's ledger lines and its journal line's delete, in the same transaction as its records
    }, (db) => {
      for (const c of retired) {
        const updated = db.prepare(`UPDATE retired_results SET stats=COALESCE(?,stats),last_result=?,rated_once=max(rated_once,?)
          WHERE account_id=?`).run(c.stats ?? null, JSON.stringify(c.mark), Number(c.rated === true), c.accountId);
        if (updated.changes !== 1) throw new StoreError('not-found', `account ${c.accountId}`);
      }
      if (lines) writeResultsChange(db, lines);
    });
  }

  /**
   * SVC-23a (research 155 §4.2, research 264 §3): one void applied -- each account's record and rated-once flag as the
   * void restores them, and the void's record -- in one change, all or nothing. A match voided before is refused
   * (`taken`). The store holds the records, not the rule: what a void restores is `stats/void.ts`'s. The accounts' marks
   * and last entries stay as they are (a mark never goes back: the voided results are never applied again).
   */
  applyVoid(v: { changes: readonly VoidChange[]; record: VoidRecord }, lines?: ResultsChange): void {
    if (lines) checkResultsChange(lines);
    const retired: VoidChange[] = [];
    this.commit((d) => {
      const k = voidKey(v.record.match);
      if (d.voids.some((x) => voidKey(x.match) === k)) throw new StoreError('taken', `the match ${k} is voided already`);
      for (const c of v.changes) {
        const a = this.mutableAccount(d, c.accountId);
        if (!a) { retired.push(c); continue; }
        a.stats = blob(c.stats, WIDTHS.accountStats, 'the account stats');
        a.ratedOnce = c.ratedOnce;
      }
      d.voids.push(structuredClone(v.record));
      // SA-11c P3: the void's ledger line in the same transaction as its records
    }, (db) => {
      for (const c of retired) {
        const updated = db.prepare('UPDATE retired_results SET stats=?,rated_once=? WHERE account_id=?')
          .run(c.stats, Number(c.ratedOnce), c.accountId);
        if (updated.changes !== 1) throw new StoreError('not-found', `account ${c.accountId}`);
      }
      if (lines) writeResultsChange(db, lines);
    });
  }

  /** UpdateLadderStats (Lobby 0xce): type 0 an account's, type 1 a clan's (research 97 §3). */
  setLadder(type: 0 | 1, id: number, stats: readonly number[]): void {
    this.commit((d) => {
      if (stats.length !== LADDER_STATS_COUNT_READING) throw new StoreError('width', `a ladder post of ${stats.length} ints`);
      if (!stats.every((v) => Number.isInteger(v) && v >= -0x80000000 && v <= 0x7fffffff)) throw new StoreError('format', 'a ladder value is no int32');
      if (type === 0) this.need(d, id).ladder = [...stats];
      else this.needLiveClan(d, id).ladder = [...stats];
    });
  }

  /**
   * SVC-24: a side's record of a mission kept (`FUN_002fb610`: the mission's entry found, else the first free one of the
   * 0x80; with none free nothing is kept -- here `state`). The record is checked for its widths only: which items a
   * record may name is the endpoint's (`loadoutHttp.ts`), which a map admits the room's at the launch.
   */
  setLoadout(id: number, mission: string, side: LoadoutSide, profile: LoadoutProfile): void {
    this.commit((d) => {
      if (!LOADOUT_MISSION.test(mission)) throw new StoreError('width', 'the mission does not fit 8 bytes');
      if (side !== 'seal' && side !== 'terrorist') throw new StoreError('format', 'the side');
      if (!isLoadoutProfile(profile)) throw new StoreError('width', 'the record');
      const a = this.need(d, id);
      const list = (a.loadouts ??= []);
      const key = mission.toUpperCase();
      let r = list.find((l) => l.mission.toUpperCase() === key);
      if (!r) {
        if (list.length >= LOADOUT_MISSIONS_MAX) throw new StoreError('full', `the table holds ${LOADOUT_MISSIONS_MAX} missions`);
        r = { mission: key, seal: null, terrorist: null };
        list.push(r);
      }
      r[side] = { charSet: profile.charSet, items: [...profile.items] as LoadoutProfile['items'], valid: profile.valid };
    });
  }

  /** SVC-24: every record of the account dropped (`LoadoutStore.deleteLoadouts`). */
  deleteLoadouts(id: number): void {
    this.commit((d) => { delete this.need(d, id).loadouts; });
  }

  // --- remember tokens ---

  /** A new chain's first token (SVC-03a): `chain` its own hash, born now, nothing rotated out. */
  addRememberToken(id: number, tokenHash: string): void {
    this.commit((d) => {
      this.freeTokenHash(d, tokenHash);
      const now = this.now();
      this.need(d, id).tokens.push({ hash: tokenHash, created: now, lastUsed: now, chain: tokenHash, chainBorn: now, retired: [] });
    });
  }

  /**
   * SVC-03a: a rotation -- the live token `oldHash` replaced by `newHash` in the same chain: issued and used now, the
   * chain and its birth kept, `oldHash` appended to the rotated-out list (the oldest let go past
   * `REMEMBER_RETIRED_MAX`). A new hash any token holds, live or rotated out, is `taken`.
   */
  rotateRememberToken(oldHash: string, newHash: string): void {
    this.commit((d) => {
      if (!TOKEN_HASH.test(newHash)) throw new StoreError('format', 'a token hash is 64 hex digits');
      const a = this.need(d, this.tokenOwner(d, oldHash).id);
      this.freeTokenHash(d, newHash);
      const at = a.tokens.findIndex((t) => t.hash === oldHash);
      const old = a.tokens[at]!;
      const now = this.now();
      a.tokens[at] = { hash: newHash, created: now, lastUsed: now, chain: old.chain, chainBorn: old.chainBorn, retired: [...old.retired, oldHash].slice(-REMEMBER_RETIRED_MAX) };
    });
  }

  touchRememberToken(tokenHash: string): void {
    this.commit((d) => { this.needToken(d, tokenHash).lastUsed = this.now(); });
  }

  /** Drops the live token `tokenHash`: its chain, the rotated-out hashes with it (SVC-03a). */
  dropRememberToken(tokenHash: string): void {
    this.commit((d) => {
      const a = this.need(d, this.tokenOwner(d, tokenHash).id); // a token hash is unique over every account
      a.tokens = a.tokens.filter((t) => t.hash !== tokenHash);
    });
  }

  /**
   * SVC-03a (N1 of the review): drops the chain `chainId` -- its token row at whatever rotation it is now, the
   * rotated-out hashes with it. Returns the row dropped, or null when no token carries that chain id (already gone:
   * nothing is written). A caller holding a copy from before an await drops the chain, not a token that may have
   * rotated meanwhile.
   */
  dropRememberChain(chainId: string): RememberToken | null {
    const owner = this.data.accounts.find((a) => a.tokens.some((t) => t.chain === chainId));
    if (!owner) return null;
    return this.commit((d) => {
      const a = this.need(d, owner.id);
      const t = a.tokens.find((x) => x.chain === chainId)!;
      a.tokens = a.tokens.filter((x) => x.chain !== chainId);
      return { ...t, retired: [...t.retired] };
    });
  }

  /**
   * Drops every chain whose token was last used before `cutoff`, or (SVC-03a) whose chain was born at or before `bornBy`
   * (ms); returns how many. The figures are the account service's (`REMEMBER_TOKEN_IDLE_MS_OWNER`,
   * `REMEMBER_CHAIN_MAX_MS_OWNER`).
   */
  dropRememberTokensIdleSince(cutoff: number, bornBy = -Infinity): number {
    const gone = (t: RememberToken): boolean => t.lastUsed < cutoff || t.chainBorn <= bornBy;
    // Nothing due: no write (the account service runs this hourly, F4 of SVC-03a's review; a commit moves the generation).
    if (!this.data.accounts.some((a) => a.tokens.some(gone))) return 0;
    return this.commit((d) => {
      let dropped = 0;
      for (const read of d.accounts) {
        if (!read.tokens.some(gone)) continue; // only an account that loses a token is copied
        const a = this.need(d, read.id);
        const kept = a.tokens.filter((t) => !gone(t));
        dropped += a.tokens.length - kept.length;
        a.tokens = kept;
      }
      return dropped;
    });
  }

  // --- game ids (SA-6, SA.R21 (c)) ---

  /**
   * Reserves `count` game ids (1..65536): answers the first, and the store keeps the next unreserved one
   * (`NEXT_GAME_ID_META`, from 1 in a new database) -- written before any of them is used, so a crash or a restart never
   * hands out an id twice; the ids of a block not used are skipped. One transaction outside the document (the generation
   * is neither checked nor moved; the instance is). Ids stay within a signed 32-bit world id: a store past it refuses
   * (`full`).
   */
  reserveGameIds(count: number): number {
    if (!Number.isSafeInteger(count) || count < 1 || count > 65_536) throw new StoreError('format', 'a game id block is 1..65536');
    return this.sessionWrite((db) => {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(NEXT_GAME_ID_META) as { value: string } | undefined;
      const first = row === undefined ? 1 : Number(row.value);
      if (!Number.isSafeInteger(first) || first < 1) throw new StoreError('corrupt', 'the next game id');
      if (first + count - 1 > 0x7fffffff) throw new StoreError('full', 'the game ids');
      setMeta(db, NEXT_GAME_ID_META, String(first + count));
      return first;
    });
  }

  // --- a host's results, seen once (SA-8a, SA.R23 (1)) ---

  /** SA-8a: a host result's seen row (`SPLIT_GAME_META_PREFIX`), or null when central never decided on it. */
  hostResultSeen(key: HostResultKey): HostResultSeen | null {
    if (!isHostResultKey(key)) throw new StoreError('format', 'a host result key');
    return this.sessionWrite((db) => {
      const s = readSplitGame(db, key.game).seen[seenKeyText(key)];
      return s ? { ...s } : null;
    });
  }

  /**
   * SA-8a: host results' seen rows written, in one transaction outside the document (as `reserveGameIds`): each key's
   * outcome, a `journaled` never replaced by a `refused` (the journal's line is the stronger fact). Any other field of a
   * game's row is kept as it was.
   */
  noteHostResults(entries: readonly HostSeenNote[]): void {
    checkSeenNotes(entries);
    if (entries.length === 0) return;
    this.sessionWrite((db) => noteSeenRows(db, entries));
  }

  /**
   * P4's review L2: host results' seen rows forgotten -- a journal line that failed the replay's check was not the
   * host's (the journal altered), so its key must not answer the host's own resend `seen`.
   */
  forgetHostResults(keys: readonly HostResultKey[]): void {
    for (const k of keys) if (!isHostResultKey(k)) throw new StoreError('format', 'a host result key');
    if (keys.length === 0) return;
    this.sessionWrite((db) => forgetSeenRows(db, keys));
  }

  // --- a placed game's history and ever-held set (SA-8b, SA.R23 (2)-(3)) ---

  /**
   * LATER 3425: whether the game has a split row and that row itself does not read (`readSplitGame`'s 'corrupt'). Asked inside
   * the read, where a damaged or busy database still throws its own error and is never taken for one bad row.
   */
  splitRowUnread(game: number): boolean {
    return this.sessionWrite((db) => {
      try { readSplitGame(db, game); return false; } catch (e) {
        if (e instanceof StoreError && e.code === 'corrupt') return true;
        throw e;
      }
    });
  }

  /** SA-8b: a game's split row -- its history, its ever-held set, its seen keys -- or null when it has none. */
  splitGame(game: number): SplitGame | null {
    if (!Number.isSafeInteger(game) || game < 1) throw new StoreError('format', 'a game id');
    return this.sessionWrite((db) => {
      const has = db.prepare('SELECT 1 AS one FROM meta WHERE key = ?').get(`${SPLIT_GAME_META_PREFIX}${game}`) !== undefined;
      if (!has) return null;
      const row = readSplitGame(db, game);
      const seen: SplitGame['seen'] = [];
      for (const [text, s] of Object.entries(row.seen)) {
        const key = seenKeyOf(game, text);
        if (key) seen.push({ key, seen: structuredClone(s) });
      }
      return {
        placement: row.placement ? { ...row.placement } : null, held: { ...(row.held ?? {}) }, seen,
        resend: row.resend ? structuredClone(row.resend) : null,
        descriptor: descriptorOf(row),                                 // LATER 820: the row's share id merged in
        ...(row.bots ? { bots: [...row.bots] } : {}),                    // BOTS-LAND
      };
    });
  }

  /**
   * SA-8b: a game placed on a host (`Placement`'s `placed`): its history begun -- the host, the time, central's facts of
   * its record -- and its record's seats held (`held`, a player once a player). A placement already there is replaced
   * (game ids are never reused, SA.R21 (c): only a re-placement of the same game reaches here).
   */
  notePlacement(game: number, placement: { hostId: string; placedAt: number; password: boolean; rounds: number; roundSeconds: number; door?: string; stem?: string; rankedSlots?: boolean[] }, seats: readonly { account: number; join: number }[]): void {
    this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      row.placement = {
        hostId: placement.hostId, placedAt: placement.placedAt, password: placement.password, rounds: placement.rounds, roundSeconds: placement.roundSeconds,
        ...(placement.rankedSlots?.includes(false) ? { rankedSlots: [...placement.rankedSlots] } : {}),
        ...(placement.door !== undefined ? { door: placement.door } : {}), ...(placement.stem !== undefined ? { stem: placement.stem } : {}),   // SA-21
      };
      const held = row.held ?? {};
      for (const s of seats) held[String(s.account)] = held[String(s.account)] === 0 || s.join === 0 ? 0 : 1;
      row.held = held;
      writeSplitGame(db, game, row);
    });
  }

  /**
   * BOTS-LAND (H315's defence in depth): a match serial during which a placed game's host reported CPUs (`Placement`'s
   * `onReport`), kept on its split row so a result arriving after central's restart is refused the same. Only a placed
   * game's; a serial kept once (no write); past `SPLIT_BOT_MATCHES_MAX_ADAPTATION` the oldest let go. Answers whether the
   * row holds it now.
   */
  noteBotMatch(game: number, serial: number): boolean {
    if (!Number.isSafeInteger(game) || game < 1 || !Number.isSafeInteger(serial) || serial < 0) throw new StoreError('format', 'a bot match');
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (!row.placement) return false;                          // only a placed game's
      const bots = row.bots ?? [];
      if (bots.includes(serial)) return true;
      row.bots = [...bots, serial].sort((a, b) => a - b).slice(-SPLIT_BOT_MATCHES_MAX_ADAPTATION);
      writeSplitGame(db, game, row);
      return true;
    });
  }

  /** The first centrally validated slot for a match survives abandonment, rotation, restart and late submissions.
   * Keep the same serial window as the CPU history. A missing or expired binding is never ranked. */
  noteMatchSlot(game: number, serial: number, index: number): boolean {
    if (!Number.isSafeInteger(serial) || serial < 1 || !Number.isSafeInteger(index) || index < 0) throw new StoreError('format', 'a match slot');
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game), p = row.placement;
      if (!p?.rankedSlots || index >= p.rankedSlots.length) return false;
      const slots = p.matchSlots ?? {};
      if (slots[serial] !== undefined) return slots[serial] === index;
      slots[serial] = index;
      const serials = Object.keys(slots).map(Number).sort((a, b) => a - b);
      if (serials.length > SPLIT_BOT_MATCHES_MAX_ADAPTATION) delete slots[serials[0]!];
      p.matchSlots = slots;
      writeSplitGame(db, game, row);
      return true;
    });
  }

  /** SA-8b: an account held in a placed game (admitted by central, or a host's hold it admits): 0 as a player, 1 a watcher. */
  noteHeld(game: number, account: number, join: number): void {
    this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (!row.placement) return;                                // only a placed game's
      const held = row.held ?? {};
      const as: HeldAs = held[String(account)] === 0 || join === 0 ? 0 : 1;
      if (held[String(account)] === as) return;
      held[String(account)] = as;
      row.held = held;
      writeSplitGame(db, game, row);
    });
  }

  /**
   * SA-8b: a placed game's end, its first only (a later one -- the lobby's echo of a host-gone end -- changes nothing).
   * SA-21 (the review's F3): its descriptor dropped with it, so its password hashes leave the store (and the bucket) at the
   * game's end, not at the prune. SA-44: a `host restarted` end with `lostAt`, when its host's link was lost
   * (or its first hello after central's own restart).
   */
  endPlacement(game: number, at: number, reason: PlacementEnd, lostAt?: number, detail?: PlacementEndDetail): boolean {
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (!row.placement || row.placement.endedAt !== undefined) return false;
      row.placement = {
        ...row.placement, endedAt: at, endReason: reason, ...(lostAt !== undefined ? { lostAt } : {}),
        ...(detail !== undefined ? { endDetail: { ...detail } } : {}),   // LATER 537: a host's crashed or failed close's (F2)
      };
      delete row.descriptor;
      delete row.lobbyId;                                                // LATER 820: the share id goes with it
      writeSplitGame(db, game, row);
      return true;
    });
  }

  /** HS-008: the games whose split row did not read, each said once from this store's open. */
  private readonly unreadSplitGames = new Set<number>();

  /**
   * HS-008 (LATER 2835): every split row that reads, by game id, for the reads of all of them. A row that does not
   * (`readSplitGame`'s 'corrupt': damaged, or a newer build's field after a rollback) costs its own game alone: stepped
   * over, never written or deleted -- a build that reads it finds it as it was -- and its game's id said once at error
   * level. Any other failure throws as before, and a read of one game still throws on its own row.
   */
  private readableSplitGames(db: Db): [number, SplitGameRow][] {
    const out: [number, SplitGameRow][] = [];
    for (const game of splitGameIds(db).sort((a, b) => a - b)) {
      try { out.push([game, readSplitGame(db, game)]); } catch (e) {
        if (!(e instanceof StoreError) || e.code !== 'corrupt') throw e;
        if (this.unreadSplitGames.has(game)) continue;
        this.unreadSplitGames.add(game);
        storeLog({ level: 'error', msg: 'a saved game does not read: stepped over, its row left as it is', game });
      }
    }
    return out;
  }

  /**
   * SA-21 (SA.R21 (c) as amended; replacing SA-8b's close of every open placement at central's open): the placements
   * still open, by game id, each with its history, its lobby descriptor (null: none kept -- a placement an older build
   * made) and its ever-held set, for a restarted central to make each game again (`Placement`'s open).
   */
  openPlacements(): OpenPlacement[] {
    return this.sessionWrite((db) => {
      const out: OpenPlacement[] = [];
      for (const [game, row] of this.readableSplitGames(db)) {
        if (!row.placement || row.placement.endedAt !== undefined) continue;
        out.push({ game, placement: { ...row.placement }, descriptor: descriptorOf(row), held: { ...(row.held ?? {}) } });   // LATER 820: with its share id
      }
      return out;
    });
  }

  /**
   * SA-8c: a placed game held for an operator's resend -- one of `hostId`'s results of it refused at `at` -- only when
   * the game was placed on that host (a host holds none of another's). The hold's start is its first refusal's (a later
   * refusal never extends it). `unread`: the digest of a report central could not read, kept with its first time (the
   * review's F1: only those bytes, and only for a key with no row). Answers whether the game is held.
   */
  holdForResend(game: number, hostId: string, at: number, unread?: string): boolean {
    if (!Number.isSafeInteger(game) || game < 1 || !Number.isSafeInteger(at) || (unread !== undefined && (typeof unread !== 'string' || unread === ''))) {
      throw new StoreError('format', 'a resend hold');
    }
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (!row.placement || row.placement.hostId !== hostId) return false;
      if (row.resend && (unread === undefined || row.resend.unread[unread] !== undefined)) return true;
      // SA-8e: a held game's unread digests capped (a flood of unreadable reports, past the dead-letter bound too)
      if (row.resend && Object.keys(row.resend.unread).length >= SPLIT_RESEND_UNREAD_MAX_ADAPTATION) return true;
      const hold: SplitResendHold = row.resend ?? { since: at, unread: {}, retried: {}, released: {}, recovered: {} };
      if (unread !== undefined) hold.unread[unread] ??= at;
      row.resend = hold;
      writeSplitGame(db, game, row);
      return true;
    });
  }

  /**
   * SA-21 (SA.R21 (c) as amended): a placed game's lobby descriptor kept on its split row -- written at its placement and
   * at each change (`RoomService.onDescriptor`) -- for a restarted central to make the game again. Only for a game placed
   * on `hostId` and not ended; its passwords are kept hashes only (the shape refuses anything else). Answers whether it
   * was written. LATER 820 (the batch review's finding 2): its share id (`lobbyId`, a text when present) is written to the
   * row's own `lobbyId`, and the descriptor is stored without it -- exactly the four keys an older build reads.
   */
  noteGameDescriptor(game: number, hostId: string, descriptor: GameDescriptor): boolean {
    const { lobbyId, ...stored } = descriptor;
    if (!isDescriptor(stored, game) || (lobbyId !== undefined && typeof lobbyId !== 'string')) throw new StoreError('format', 'a game\'s descriptor');
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (!row.placement || row.placement.hostId !== hostId || row.placement.endedAt !== undefined) return false;
      row.descriptor = structuredClone(stored);
      if (lobbyId !== undefined) row.lobbyId = lobbyId;
      else delete row.lobbyId;
      // Keep the durable placement route in step with an authoritative playlist transition.
      if (descriptor.record.rotation) row.placement.stem = `MP${descriptor.record.gameLevel}`;
      writeSplitGame(db, game, row);
      return true;
    });
  }

  /**
   * SA-21b: a placed forge lobby's state kept on its split row (`StoredForgeLobby`), whole, replacing what was there --
   * at its placement and at each change. Refused (`format`) unless it reads, so no guest's id or name reaches the store;
   * false for a game with a placement (a lobby game's row is never a forge lobby's).
   */
  noteForgeLobby(game: number, lobby: StoredForgeLobby): boolean {
    if (!Number.isSafeInteger(game) || game < 1 || !isForgeLobby(lobby)) throw new StoreError('format', 'a forge lobby');
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (row.placement) return false;
      row.forge = structuredClone(lobby);
      writeSplitGame(db, game, row);
      return true;
    });
  }

  /**
   * SA-21b: a placed forge lobby's state deleted at its end -- its layout and hashes leave the store with it (FG.R19,
   * FG-48a: nothing outlives the lobby); the row itself with them when nothing else is on it. Answers whether one was there.
   */
  endForgeLobby(game: number): boolean {
    if (!Number.isSafeInteger(game) || game < 1) throw new StoreError('format', 'a game id');
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (!row.forge) return false;
      delete row.forge;
      if (!row.placement && row.held === undefined && row.resend === undefined && Object.keys(row.seen).length === 0) {
        db.prepare('DELETE FROM meta WHERE key = ?').run(`${SPLIT_GAME_META_PREFIX}${game}`);
      } else writeSplitGame(db, game, row);
      return true;
    });
  }

  /** SA-21b: every placed forge lobby kept, by game id -- what a restarted central makes again (`ForgeLobbies`). */
  openForgeLobbies(): { game: number; lobby: StoredForgeLobby }[] {
    return this.sessionWrite((db) => {
      const out: { game: number; lobby: StoredForgeLobby }[] = [];
      for (const [game, row] of this.readableSplitGames(db)) {
        if (row.forge) out.push({ game, lobby: structuredClone(row.forge) });
      }
      return out;
    });
  }

  /**
   * SA-8c (the review's F3): a mark on a held game's hold -- `retried`, a key central answered `retry` with the digest of
   * those bytes (the first kept; at most `SPLIT_RESEND_RETRIED_MAX_ADAPTATION`); `released`, a key whose resend was
   * counted after a refusal; `recovered` (the re-check's finding 1), any key a resend counted. Only on a game placed on
   * `hostId` and held already. Answers whether it was kept.
   */
  noteResendHold(game: number, hostId: string, mark: { retried: { serial: number; startedAt: number; key: number | 'end'; digest: string } }
    | { released: { serial: number; startedAt: number; key: number | 'end' } } | { recovered: { serial: number; startedAt: number; key: number | 'end' } }): boolean {
    return this.sessionWrite((db) => {
      const row = readSplitGame(db, game);
      if (!row.placement || row.placement.hostId !== hostId || !row.resend) return false;
      if ('retried' in mark) {
        const k = `${mark.retried.serial} ${mark.retried.startedAt} ${mark.retried.key}`;
        if (row.resend.retried[k] !== undefined) return true;
        if (Object.keys(row.resend.retried).length >= SPLIT_RESEND_RETRIED_MAX_ADAPTATION) return false;
        row.resend.retried[k] = mark.retried.digest;
      } else {
        const [list, k] = 'released' in mark ? [row.resend.released, mark.released] : [row.resend.recovered, mark.recovered];
        const m = `${k.serial} ${k.startedAt}`;
        const keys = list[m] ?? [];
        if (keys.includes(k.key)) return true;
        list[m] = [...keys, k.key];
      }
      writeSplitGame(db, game, row);
      return true;
    });
  }

  /**
   * SA-8b: the split rows of games ended before `before` deleted (their history, ever-held set and seen keys): a result
   * for one after it is refused as not placed there, so the rows stay bounded. Answers how many went. SA-8c: a game held
   * for a resend (`holdForResend`) is kept until its hold began before `heldBefore` (`RESULTS_RESEND_KEEP_MS_ADAPTATION`
   * ago, the placement's call).
   */
  pruneSplitGames(before: number, heldBefore: number = before): number {
    return this.sessionWrite((db) => {
      let n = 0;
      for (const [game, row] of this.readableSplitGames(db)) {
        if (row.forge) continue;                                         // SA-21b: a placed forge lobby's, deleted at its end only
        const last = row.placement ? row.placement.endedAt : Math.max(-Infinity, ...Object.values(row.seen).map((s) => s.at));
        if (last === undefined || last >= before) continue;
        if (row.resend && row.resend.since >= heldBefore) continue;   // SA-8c: held for the operator's resend
        db.prepare('DELETE FROM meta WHERE key = ?').run(`${SPLIT_GAME_META_PREFIX}${game}`);
        n++;
      }
      return n;
    });
  }

  // --- login sessions (NET-DRAIN, OT.R38 / H117; schema 2) ---

  /**
   * The sessions still in force at `now` (`expires` not passed), by account; the ended ones deleted first, in the same
   * transaction. Read at the service's start (`AccountService`'s constructor).
   */
  loadSessions(now: number): SessionRow[] {
    return this.sessionWrite((db) => {
      db.prepare('DELETE FROM sessions WHERE expires < ?').run(now);
      return (db.prepare('SELECT hash, account_id, created, last_used, expires, renew, proved FROM sessions ORDER BY account_id').all() as Record<string, number | string | null>[])
        .map((r) => ({ hash: String(r.hash), accountId: Number(r.account_id), created: Number(r.created), lastUsed: Number(r.last_used), expires: Number(r.expires),
          renew: r.renew === null ? null : String(r.renew), proved: Number(r.proved) }));
    });
  }

  /**
   * The service's batch (`AccountService.flushSessions`), one transaction: the ended sessions' rows deleted, the logins'
   * rows written (each replacing any row its account still had: one session an account; an account gone since is
   * skipped), then the renewals (ROLLING-SIGN-IN; a gone row is skipped) and the last uses (`hash` -> ms; a use never
   * moves one back, a gone row is skipped).
   */
  writeSessions(batch: { drop: readonly string[]; put: readonly SessionRow[]; touch: ReadonlyMap<string, number>; roll?: ReadonlyMap<string, SessionRoll> }): void {
    for (const row of batch.put) if (!TOKEN_HASH.test(row.hash)) throw new StoreError('format', 'a session hash is 64 hex digits');
    if (batch.drop.length === 0 && batch.put.length === 0 && batch.touch.size === 0 && !batch.roll?.size) return;
    this.sessionWrite((db) => {
      const drop = db.prepare('DELETE FROM sessions WHERE hash = ?');
      for (const hash of batch.drop) drop.run(hash);
      const clear = db.prepare('DELETE FROM sessions WHERE account_id = ? OR hash = ?');
      const put = db.prepare('INSERT INTO sessions (hash, account_id, created, last_used, expires, renew, proved) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const row of batch.put) {
        if (!this.data.accounts.some((a) => a.id === row.accountId)) continue;
        // ROLLING-SIGN-IN: a ban written meanwhile, by another process too, deleted no row that was not here yet
        if (this.signInBarred(db, row.accountId)) continue;
        clear.run(row.accountId, row.hash);
        put.run(row.hash, row.accountId, row.created, row.lastUsed, row.expires, row.renew, row.proved);
      }
      const roll = db.prepare('UPDATE sessions SET expires = ?, renew = ?, proved = ? WHERE hash = ?');
      for (const [hash, r] of batch.roll ?? []) roll.run(r.expires, r.renew, r.proved, hash);
      const touch = db.prepare('UPDATE sessions SET last_used = max(last_used, ?) WHERE hash = ?');
      for (const [hash, at] of batch.touch) touch.run(at, hash);
    });
  }

  /** ROLLING-SIGN-IN: whether the account may not sign in, read inside the caller's transaction (`writeSessions`): a kind of store without bans refuses nobody. */
  protected signInBarred(_db: Db, _accountId: number): boolean { return false; }

  /** A logoff's session (or several), deleted now in one transaction. */
  dropSessions(hashes: Iterable<string>): void {
    const list = [...hashes];
    if (list.length === 0) return;
    this.sessionWrite((db) => {
      const stmt = db.prepare('DELETE FROM sessions WHERE hash = ?');
      for (const hash of list) stmt.run(hash);
    });
  }

  /**
   * A write of the sessions table alone (and SVC-23g's clear of the owed restore markers, `settleRestores`): one
   * connection and one `BEGIN IMMEDIATE` transaction, as a change's, but outside the document -- the generation is neither
   * checked nor bumped (a session's write never makes a document change stale); the instance is checked, so a store whose
   * database was restored or recreated under it writes nothing (`stale`).
   */
  protected sessionWrite<T>(fn: (db: Db) => T): T {
    if (this.closed) throw new StoreError('state', 'the store is closed');
    // SA-26: inside a batch, its own connection and transaction -- each call a savepoint, so a call that throws undoes
    // only its own writes, as its own transaction would; the batch's COMMIT is the one fsync
    if (this.batchDb) {
      const db = this.batchDb;
      // the review's F1: a whole-transaction rollback (SQLITE_FULL, IOERR, NOMEM roll it all back) leaves no transaction --
      // a savepoint then would open its own and commit alone: the batch is aborted, every later write in it refused
      if (this.batchAborted || !db.isTransaction) {
        this.batchAborted = true;
        throw new StoreError('state', 'the results batch was rolled back: nothing of it is written');
      }
      db.exec('SAVEPOINT session_write');
      try {
        const out = fn(db);
        db.exec('RELEASE session_write');
        return out;
      } catch (e) {
        try {
          db.exec('ROLLBACK TO session_write');
          db.exec('RELEASE session_write');
        } catch {
          this.batchAborted = true;                                      // the transaction itself gone: the batch with it
        }
        if (!db.isTransaction) this.batchAborted = true;
        throw mapSqlite(e, 'format');
      }
    }
    this.settleWrite();                                          // LOAD-TEST READINESS (c): not beside the writer's transaction
    if (!existsSync(this.file)) throw new StoreError('stale', 'the database is gone from under this store; reopen it');
    const db = connect(this.file, CHANGE_BUSY_MS);
    try {
      return transaction(db, () => {
        if (!hasSchema(db) || readInstance(db) !== this.instance) throw new StoreError('stale', 'the database changed under this store; reopen it');
        return fn(db);
      });
    } catch (e) {
      throw mapSqlite(e, 'format');
    } finally {
      db.close();
    }
  }

  // --- buddies and ignore ---

  addFriend(id: number, otherId: number): void { this.relate('friends', id, otherId, true); }
  removeFriend(id: number, otherId: number): void { this.relate('friends', id, otherId, false); }
  addIgnored(id: number, otherId: number): void { this.relate('ignored', id, otherId, true); }
  removeIgnored(id: number, otherId: number): void { this.relate('ignored', id, otherId, false); }

  /**
   * SVC-16: a friend request from `fromId` waits for `toId`'s answer, stamped with the store's clock. Either account
   * unknown, `not-found`; from the account itself, or one already waiting from `fromId`, `state`.
   */
  addFriendRequest(toId: number, fromId: number): void {
    this.commit((d) => {
      this.find(d, fromId);
      const to = this.need(d, toId);
      if (fromId === toId || to.friendRequests.some((r) => r.from === fromId)) throw new StoreError('state', 'a friend request already waits');
      to.friendRequests.push({ from: fromId, at: this.now() });
    });
  }

  /** SVC-16: `fromId`'s request to `toId` taken away unanswered (a rejection; a confirmation that adds no one). None waiting, `not-found`. */
  dropFriendRequest(toId: number, fromId: number): void {
    this.commit((d) => { this.unask(d, toId, fromId); });
  }

  /**
   * SVC-16: `fromId`'s request to `toId` confirmed, in one change -- the request taken away and `toId` added to `fromId`'s
   * friends (the requester's list; research 268 §2.3). None waiting, `not-found`; `toId` already on the list, `state`.
   */
  acceptFriendRequest(toId: number, fromId: number): void {
    this.commit((d) => {
      this.unask(d, toId, fromId);
      const from = this.need(d, fromId);
      if (from.friends.includes(toId)) throw new StoreError('state', 'already in friends');
      from.friends.push(toId);
    });
  }

  // --- clans ---

  createClan(leaderId: number, name: string): ClanRecord {
    return this.commit((d) => {
      field(name, WIDTHS.clanName, 'the clan name');
      const leader = this.need(d, leaderId);
      if (d.clans.some((c) => !c.disbanded && nameKey(c.name) === nameKey(name))) throw new StoreError('taken', 'the clan name');
      if (leader.clanId !== null) throw new StoreError('state', 'the account is in a clan');
      const c: ClanRecord = {
        id: d.next.clan++, name, leaderId, memberIds: [leaderId], stats: zeroBlob(WIDTHS.clanStats), ladder: null,
        invitations: [], messages: [], disbanded: false,
      };
      leader.clanId = c.id;
      d.clans.push(c);
      return c;
    });
  }

  /** The members leave, the undecided invitations are revoked (as Horizon's DeleteClan, DbController.cs:1579-1585). */
  disbandClan(id: number): void {
    this.commit((d) => {
      const c = this.needLiveClan(d, id);
      for (const m of c.memberIds) this.need(d, m).clanId = null;
      for (const i of c.invitations) if (i.status === 0) i.status = 3;
      c.memberIds = [];
      c.disbanded = true;
    });
  }

  addClanMember(clanId: number, accountId: number): void {
    this.commit((d) => {
      const c = this.needLiveClan(d, clanId);
      const a = this.need(d, accountId);
      if (a.clanId !== null) throw new StoreError('state', 'the account is in a clan');
      a.clanId = c.id;
      c.memberIds.push(a.id);
    });
  }

  /** A member leaves; the leader cannot, until leadership is transferred or the clan disbanded. */
  removeClanMember(clanId: number, accountId: number): void {
    this.commit((d) => {
      const c = this.needLiveClan(d, clanId);
      if (!c.memberIds.includes(accountId)) throw new StoreError('not-found', 'not a member');
      if (c.leaderId === accountId) throw new StoreError('state', 'the leader');
      c.memberIds = c.memberIds.filter((m) => m !== accountId);
      this.need(d, accountId).clanId = null;
    });
  }

  setClanLeader(clanId: number, accountId: number): void {
    this.commit((d) => {
      const c = this.needLiveClan(d, clanId);
      if (!c.memberIds.includes(accountId)) throw new StoreError('state', 'the new leader is no member');
      c.leaderId = accountId;
    });
  }

  /** UpdateClanStats (Lobby 0x84): the 256-byte blob. */
  setClanStats(clanId: number, stats: Uint8Array): void {
    this.commit((d) => { this.needLiveClan(d, clanId).stats = blob(stats, WIDTHS.clanStats, 'the clan stats'); });
  }

  /** One undecided invitation per target and clan. */
  addClanInvitation(clanId: number, targetId: number, message: string): ClanInvitation {
    return this.commit((d) => {
      field(message, WIDTHS.clanMessage, 'the invitation');
      const c = this.needLiveClan(d, clanId);
      this.find(d, targetId);
      if (c.invitations.some((i) => i.targetId === targetId && i.status === 0)) throw new StoreError('state', 'already invited');
      const inv: ClanInvitation = {
        id: d.next.clanInvitation++, targetId, message, status: 0, responseMessage: '', responseTime: null,
      };
      c.invitations.push(inv);
      return inv;
    });
  }

  /** An undecided invitation is answered (1 accept, 2 decline) or revoked (3), once. */
  respondToClanInvitation(invitationId: number, status: 1 | 2 | 3, message: string): void {
    this.commit((d) => {
      if (message !== '') field(message, WIDTHS.clanMessage, 'the response');
      const holder = d.clans.find((c) => c.invitations.some((i) => i.id === invitationId));
      const inv = holder ? this.needClan(d, holder.id).invitations.find((i) => i.id === invitationId) : undefined;
      if (!inv) throw new StoreError('not-found', 'the invitation');
      if (inv.status !== 0) throw new StoreError('state', 'already decided');
      if (![1, 2, 3].includes(status)) throw new StoreError('format', 'the status');
      inv.status = status;
      inv.responseMessage = message;
      inv.responseTime = this.now();
    });
  }

  /**
   * SVC-09: an undecided invitation accepted and its account made a member, in one change -- as Horizon's
   * `RespondToClanInvitation` records the answer and adds the member together (`DbController.cs:1854-1863`). Refused
   * whole: a decided invitation, or a disbanded clan's (revoked with it), or an account already in a clan ('state').
   */
  acceptClanInvitation(invitationId: number, message: string): void {
    this.commit((d) => {
      if (message !== '') field(message, WIDTHS.clanMessage, 'the response');
      const holder = d.clans.find((c) => c.invitations.some((i) => i.id === invitationId));
      if (!holder) throw new StoreError('not-found', 'the invitation');
      const c = this.needClan(d, holder.id);
      const inv = c.invitations.find((i) => i.id === invitationId)!;
      if (inv.status !== 0) throw new StoreError('state', 'already decided');
      if (c.disbanded) throw new StoreError('state', `clan ${c.id} is disbanded`);
      const a = this.need(d, inv.targetId);
      if (a.clanId !== null) throw new StoreError('state', 'the account is in a clan');
      inv.status = 1;
      inv.responseMessage = message;
      inv.responseTime = this.now();
      a.clanId = c.id;
      c.memberIds.push(a.id);
    });
  }

  addClanMessage(clanId: number, text: string): ClanMessage {
    return this.commit((d) => {
      field(text, WIDTHS.clanMessage, 'the clan message');
      const m: ClanMessage = { id: d.next.clanMessage++, text };
      this.needLiveClan(d, clanId).messages.push(m);
      return m;
    });
  }

  editClanMessage(clanId: number, messageId: number, text: string): void {
    this.commit((d) => {
      field(text, WIDTHS.clanMessage, 'the clan message');
      const m = this.needLiveClan(d, clanId).messages.find((x) => x.id === messageId);
      if (!m) throw new StoreError('not-found', 'the clan message');
      m.text = text;
    });
  }

  deleteClanMessage(clanId: number, messageId: number): void {
    this.commit((d) => {
      const c = this.needLiveClan(d, clanId);
      if (!c.messages.some((x) => x.id === messageId)) throw new StoreError('not-found', 'the clan message');
      c.messages = c.messages.filter((x) => x.id !== messageId);
    });
  }

  // --- announcements ---

  /** Every announcement, by id: a copy of this list alone, its cost the list's length and not the store's. */
  announcements(): Announcement[] {
    return this.data.announcements.map((a) => ({ ...a }));
  }

  addAnnouncement(body: string, from: number, to: number | null): Announcement {
    return this.commit((d) => {
      field(body, WIDTHS.announcement, 'the announcement');
      const x: Announcement = { id: d.next.announcement++, body, from, to };
      d.announcements.push(x);
      return x;
    });
  }

  removeAnnouncement(id: number): void {
    this.commit((d) => {
      if (!d.announcements.some((x) => x.id === id)) throw new StoreError('not-found', 'the announcement');
      d.announcements = d.announcements.filter((x) => x.id !== id);
    });
  }

  // --- the machinery ---

  /**
   * The change's draft (NET-STORE, research 223 §5): the document's tables and counters copied, every record still the
   * mirror's own frozen object. A mutator reaches a record it changes through `need`, `needClan`, `needLiveClan` or
   * `needToken`, which put a deep copy of that one record in the draft; a record only read stays shared. A write into a
   * shared record throws (`adoptFrozen`), so a mutator that skipped the copy fails loudly and changes nothing.
   */
  private draft(): ServiceData {
    const d = this.data;
    return { ...d, next: { ...d.next }, accounts: [...d.accounts], clans: [...d.clans], announcements: [...d.announcements], voids: [...d.voids] };
  }

  /**
   * Applies `change` to a draft (`draft`: only the records it changes are copied), validates the draft as a whole -- the
   * changed records fully, the others for their references and uniqueness (`validateData`; a rule an operation missed is
   * refused as `format`) -- then in
   * one `BEGIN IMMEDIATE` transaction checks that no other writer moved the database's generation since this store
   * last read or wrote it (`stale` if one did), writes the rows that differ, bumps the generation and commits; only then
   * adopts the copy. Returns a copy of the result. A throw at any step rolls the transaction back and leaves this
   * store's memory as it was.
   */
  protected commit<T>(change: (d: ServiceData) => T, alsoInTransaction?: (db: Db) => void, checkAdmission?: CreateCheck): T {
    if (this.closed) throw new StoreError('state', 'the store is closed');
    // SA-26: a document change is its own transaction, never inside a batch (it would wait on the batch's own lock)
    if (this.batchDb) throw new StoreError('state', 'a document change inside a results batch');
    this.settleWrite();                                          // a change on the writer thread lands first, in order
    const draft = this.draft();
    const result = change(draft);
    try {
      validateData(draft, this.kind.own);
    } catch (e) {
      if (e instanceof StoreError) throw new StoreError('format', `the change breaks the document: ${e.message}`);
      throw e;
    }
    // A database moved or deleted under the store is not made again empty here (only open makes a database).
    if (!existsSync(this.file)) throw new StoreError('stale', 'the database is gone from under this store; reopen it');
    const db = connect(this.file, CHANGE_BUSY_MS);
    let generation: number;
    try {
      generation = transaction(db, () => {
        if (!hasSchema(db) || readInstance(db) !== this.instance || readGeneration(db) !== this.generation) {
          throw new StoreError('stale', 'the database changed under this store; reopen it');
        }
        writeDiff(db, this.data, draft, this.kind.own);
        alsoInTransaction?.(db);                                 // SA-11c P2: a result's lines with its records
        setMeta(db, 'generation', String(this.generation + 1));
        this.beforeCommit?.();
        checkAdmission?.();
        return this.generation + 1;
      });
    } catch (e) {
      throw mapSqlite(e, 'format');
    } finally {
      db.close();
    }
    this.generation = generation;
    this.data = adoptFrozen(draft, this.kind.own);
    this.rev++;
    return result === undefined ? result : structuredClone(result);
  }

  /** LOAD-TEST READINESS (c): the changes handed to the writer thread, one after another (`commitOffThread`). */
  private writes: Promise<unknown> = Promise.resolve();
  /** The change the writer thread holds now, until it is taken back (`settleWrite`, `takeWrite`). */
  private inFlight: WriteInFlight | null = null;

  /**
   * LOAD-TEST READINESS (c) (an unpublished note; SVC-23c's owed create half): `commit`, with its synced write on the
   * writer thread (`./storeWriter`) instead of the thread that ticks the rooms. The change is applied to a draft and
   * validated here, as `commit` does, its rows worked out here (`writeDiff` into a list), then written there in the same
   * transaction and checks (the instance, the generation); the draft becomes the store's state only once the writer
   * answers, so a refused or failed change leaves both as they were, as `commit`'s. Such changes run one after another;
   * a synchronous change asked meanwhile waits for the one in flight (`settleWrite`) and follows it. Without the writer
   * (not found, ended) or with the tests' `beforeCommit` hook, it is `commit`. Reads meanwhile answer the state before
   * the change. A server adaptation with no original.
   */
  protected commitOffThread<T>(change: (d: ServiceData, banChecks: StoreWriteJob['banChecks']) => T, refused: () => Error, checkAdmission?: CreateCheck): Promise<T> {
    // None waiting: the change is worked out and handed over now, against the state the caller sees; else after the last.
    const write = () => this.writeOffThread(change, refused, checkAdmission);
    const turn = this.writesWaiting === 0 ? write() : this.writes.then(write);
    this.writesWaiting++;
    this.writes = turn.then(() => { this.writesWaiting--; }, () => { this.writesWaiting--; });
    return turn;
  }
  /** The changes handed to `commitOffThread` and not yet answered. */
  private writesWaiting = 0;

  private async writeOffThread<T>(change: (d: ServiceData, banChecks: StoreWriteJob['banChecks']) => T, refused: () => Error, checkAdmission?: CreateCheck): Promise<T> {
    if (this.closed) throw new StoreError('state', 'the store is closed');
    const admission = checkAdmission?.(); // another registration may have held the queue
    const writer = this.beforeCommit ? null : storeWriter();
    const banChecks: StoreWriteJob['banChecks'] = [];
    if (!writer) return this.commit((d) => change(d, banChecks), (db) => {
      if (banChecks.some(([sql, params]) => db.prepare(sql).get(...params) !== undefined)) throw refused();
    }, checkAdmission);
    this.settleWrite();
    const draft = this.draft();
    const result = change(draft, banChecks);
    try {
      validateData(draft, this.kind.own);
    } catch (e) {
      if (e instanceof StoreError) throw new StoreError('format', `the change breaks the document: ${e.message}`);
      throw e;
    }
    if (!existsSync(this.file)) throw new StoreError('stale', 'the database is gone from under this store; reopen it');
    // The rows `commit` would write, worked out here into a list (`writeDiff` asks only `prepare(sql).run(...params)`).
    const statements: [string, SQLInputValue[]][] = [];
    const recorder = { prepare: (sql: string) => ({ run: (...params: SQLInputValue[]) => { statements.push([sql, params]); } }) };
    writeDiff(recorder as unknown as Db, this.data, draft, this.kind.own);
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    const job: StoreWriteJob = {
      file: this.file, pragmas: storePragmas(CHANGE_BUSY_MS), instance: this.instance, generation: this.generation, banChecks, statements, signal: flag.buffer, port: port2,
      flags: STORE_WRITE_FLAG, ...(nextFault ? { fault: nextFault } : {}),
      ...(admission ? { admission } : {}),
    };
    nextFault = null;
    const w: WriteInFlight = { flag, port: port1, writer, instance: this.instance, draft, generation: this.generation + 1, result, refused, outcome: null };
    writer.postMessage(job, [port2]);
    this.inFlight = w;
    inFlightFlags.add(flag);
    const waitAsync = (Atomics as unknown as { waitAsync(a: Int32Array, i: number, v: number, t: number): { async: boolean; value: Promise<string> | string } }).waitAsync;
    // Its answer or its thread's end (both wake the flag), or the wait's end, which cancels a job not yet at its COMMIT.
    // One at its COMMIT is waited for without a limit (the re-review's N1): its answer or its end always comes, and the
    // wait holds no thread. A synchronous change may take it back first (`settleWrite`).
    const first = waitAsync(flag, 0, STORE_WRITE_FLAG.WAITING, writerWaitMs);
    if (first.async) await first.value;
    while (!this.takeWrite(w)) {
      const wait = waitAsync(flag, 0, STORE_WRITE_FLAG.COMMITTING, Infinity);
      if (wait.async) await wait.value;
    }
    const outcome = w.outcome!;
    if (!outcome.ok) {
      checkAdmission?.(); // report an expired session or changed membership to the initiating browser
      throw outcome.error;
    }
    return outcome.value as T;
  }

  /**
   * A change asked on this thread while one is on the writer thread: wait for that one (blocking) and take it back. One
   * deadline, STORE_WRITER_WAIT_MS, for the whole wait (the re-review's N3): its answer or its thread's end wakes it at
   * once (the exit hook, or `killStoreWriter`); a job still WAITING at the deadline is cancelled; one still at its COMMIT
   * is left in flight, for its own caller to take, and this change is refused `busy` (never a guess about the COMMIT);
   * after that first refusal a later change waits only CHANGE_BUSY_MS for it (N5), until it answers or its thread ends. A
   * thread killed from outside before its exit hook can run (ERR_WORKER_OUT_OF_MEMORY) is heard only through its 'exit'
   * event, which this blocked thread cannot hear: that one case costs this wait its whole deadline.
   */
  private settleWrite(): void {
    const w = this.inFlight;
    if (!w) return;
    const started = performance.now();                           // CRT: STORE_WAIT_LINE_MS_ADAPTATION
    const line = (outcome: 'taken' | 'busy'): void => {
      const ms = Math.round(performance.now() - started);
      if (ms >= STORE_WAIT_LINE_MS_ADAPTATION) storeLog({ level: 'warn', msg: 'store wait', ms, outcome });
    };
    // The re-check's N5: once a COMMIT has outlasted one whole wait, a later change waits for it only as long as an inline
    // change waits for the database's lock (CHANGE_BUSY_MS), so a hung disk does not stall every change the full bound.
    const end = performance.now() + (w.overdue ? CHANGE_BUSY_MS : writerWaitMs);
    for (const v of [STORE_WRITE_FLAG.WAITING, STORE_WRITE_FLAG.COMMITTING]) {
      while (Atomics.load(w.flag, 0) === v && performance.now() < end) Atomics.wait(w.flag, 0, v, Math.max(0, end - performance.now()));
    }
    if (!this.takeWrite(w)) {
      w.overdue = true;
      line('busy');
      throw new StoreError('busy', 'a change on the store writer is at its commit; try again');
    }
    line('taken');
  }

  /**
   * The writer's answer read (once): the draft adopted and the generation bumped, or the change's error kept. A job still
   * WAITING is cancelled here (the writer, finding it so, writes nothing): refused `busy`, as one the writer's end left
   * before its COMMIT. One whose writer ended at its COMMIT without an answer is settled by the file: the store reloads
   * it, and the change landed if the file is the same database at the change's generation -- so memory never stays behind
   * the file (the batch review's F1). One whose live writer is at its COMMIT is not settled: false, kept in flight until
   * its answer or its end (the re-review's N1).
   */
  private takeWrite(w: WriteInFlight): boolean {
    if (w.outcome) return true;
    Atomics.compareExchange(w.flag, 0, STORE_WRITE_FLAG.WAITING, STORE_WRITE_FLAG.CANCELLED);
    const state = Atomics.load(w.flag, 0);
    const answer = receiveMessageOnPort(w.port)?.message as StoreWriteAnswer | undefined;
    // A live writer at its COMMIT with no answer yet: unknown, never guessed (the re-review's N1) -- kept in flight.
    if (!answer && state === STORE_WRITE_FLAG.COMMITTING) return false;
    inFlightFlags.delete(w.flag);
    if (this.inFlight === w) this.inFlight = null;
    w.port.close();
    if (state === STORE_WRITE_FLAG.DEAD || state === STORE_WRITE_FLAG.DEAD_COMMITTING) writerDied(w.writer);
    const nothing = (why: string): void => { w.outcome = { ok: false, error: new StoreError('busy', `${why}: nothing was written`) }; };
    if (!answer && (state === STORE_WRITE_FLAG.CANCELLED || state === STORE_WRITE_FLAG.DEAD)) {
      nothing(state === STORE_WRITE_FLAG.DEAD ? 'the store writer ended before the write' : 'the store writer did not answer in time');
    } else if (!answer) {
      try {
        this.reload();
      } catch (e) {
        w.outcome = { ok: false, error: e };
        return true;
      }
      // Landed if the file is this database (no restore or recreation since) at the change's generation or past it.
      if (this.instance === w.instance && this.generation >= w.generation) w.outcome = { ok: true, value: w.result === undefined ? w.result : structuredClone(w.result) };
      else nothing('the store writer ended at its commit, which did not land');
    } else if ('cancelled' in answer) {
      nothing('the store writer did not answer in time');
    } else if ('banned' in answer || 'admissionRefused' in answer) {
      w.outcome = { ok: false, error: w.refused() };
    } else if (answer.ok) {
      this.generation = w.generation;
      this.data = adoptFrozen(w.draft, this.kind.own);
      this.rev++;
      w.outcome = { ok: true, value: w.result === undefined ? w.result : structuredClone(w.result) };
    } else if (answer.stale !== undefined) {
      w.outcome = { ok: false, error: new StoreError('stale', answer.stale) };
    } else {
      const mapped = mapSqlite({ code: answer.code, errcode: answer.errcode, message: answer.message }, 'format');
      w.outcome = { ok: false, error: mapped instanceof Error ? mapped : new Error(answer.message) };
    }
    return true;
  }

  /**
   * LOAD-TEST READINESS (c): `createAccount` with its write on the writer thread (`commitOffThread`) -- the account
   * service's create, so a burst of creations does not lengthen the rooms' tick by its synced writes.
   */
  createAccountOffThread(name: string, passwordHash: string): Promise<AccountRecord> {
    return this.commitOffThread((d) => this.addAccount(d, name, passwordHash), () => new StoreError('state', 'the account was refused as it was written'));
  }

  private relate(list: 'friends' | 'ignored', id: number, otherId: number, add: boolean): void {
    this.commit((d) => {
      const a = this.need(d, id);
      this.find(d, otherId);
      const has = a[list].includes(otherId);
      if (add) {
        if (has || otherId === id) throw new StoreError('state', `already in ${list}`);
        a[list].push(otherId);
      } else {
        if (!has) throw new StoreError('not-found', `not in ${list}`);
        a[list] = a[list].filter((x) => x !== otherId);
      }
    });
  }

  /** SVC-16: the request from `fromId` taken off `toId`'s waiting ones, in the draft. */
  private unask(d: ServiceData, toId: number, fromId: number): void {
    const to = this.need(d, toId);
    if (!to.friendRequests.some((r) => r.from === fromId)) throw new StoreError('not-found', 'no friend request waits');
    to.friendRequests = to.friendRequests.filter((r) => r.from !== fromId);
  }

  protected checkHash(hash: string): void {
    if (typeof hash !== 'string' || !PASSWORD_HASH.test(hash)) throw new StoreError('format', 'not an argon2id or scrypt hash');
  }

  /** The account, read only (the mirror's own record in a draft): for a lookup that changes nothing. */
  protected find(d: ServiceData, id: number): AccountRecord {
    const a = d.accounts.find((x) => x.id === id);
    if (!a) throw new StoreError('not-found', `account ${id}`);
    return a;
  }

  /** The account, to change: its own deep copy in the draft (made once; `draft`). Never on the mirror itself. */
  protected need(d: ServiceData, id: number): AccountRecord {
    const a = this.mutableAccount(d, id);
    if (!a) throw new StoreError('not-found', `account ${id}`);
    return a;
  }

  private mutableAccount(d: ServiceData, id: number): AccountRecord | undefined {
    const i = d.accounts.findIndex((x) => x.id === id);
    if (i < 0) return undefined;
    if (Object.isFrozen(d.accounts[i])) d.accounts[i] = structuredClone(d.accounts[i]!);
    return d.accounts[i]!;
  }

  /** The clan, read only. */
  private findClan(d: ServiceData, id: number): ClanRecord {
    const c = d.clans.find((x) => x.id === id);
    if (!c) throw new StoreError('not-found', `clan ${id}`);
    return c;
  }

  /** The clan, to change: its own deep copy in the draft, as `need`. */
  protected needClan(d: ServiceData, id: number): ClanRecord {
    const i = d.clans.findIndex((x) => x.id === id);
    if (i < 0) throw new StoreError('not-found', `clan ${id}`);
    if (Object.isFrozen(d.clans[i])) d.clans[i] = structuredClone(d.clans[i]!);
    return d.clans[i]!;
  }

  private needLiveClan(d: ServiceData, id: number): ClanRecord {
    const c = this.needClan(d, id);
    if (c.disbanded) throw new StoreError('state', `clan ${id} is disbanded`);
    return c;
  }

  /** SVC-03a: refuses a token hash out of shape (`format`) or held by any token, live or rotated out (`taken`). */
  private freeTokenHash(d: ServiceData, tokenHash: string): void {
    if (!TOKEN_HASH.test(tokenHash)) throw new StoreError('format', 'a token hash is 64 hex digits');
    if (d.accounts.some((a) => a.tokens.some((t) => t.hash === tokenHash || t.retired.includes(tokenHash)))) throw new StoreError('taken', 'the token');
  }

  /** The account holding the token, read only. */
  private tokenOwner(d: ServiceData, tokenHash: string): AccountRecord {
    const a = d.accounts.find((x) => x.tokens.some((t) => t.hash === tokenHash));
    if (!a) throw new StoreError('not-found', 'the token');
    return a;
  }

  /** The token, to change: in its account's copy (`need`). */
  private needToken(d: ServiceData, tokenHash: string): RememberToken {
    return this.need(d, this.tokenOwner(d, tokenHash).id).tokens.find((x) => x.hash === tokenHash)!;
  }
}
