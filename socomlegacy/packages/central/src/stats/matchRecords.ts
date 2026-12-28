import type { HostedReplayRow, LinkMatchRecords, MatchRecordIn } from '../controlLink';
import { countsForLadderAt } from '../ladder';
import { RULES_SET, SECURITY_LEVEL, type GameRecord } from '../lobby';
import { isoMs } from '../../../match/src/replay/retention';
import { matchRowId, type MatchPlayerCounts, type MatchPlayerRow, type MatchReason, type MatchRow, type MatchRowsTx, type ReplayRowIn, type ServiceStore } from '../serviceStore';
import type { MatchBlock } from '../../../match/src/stats/accountStats';
import { MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION, type MatchRecordOpen } from '../../../match/src/stats/matchRecord';
import { SIDE_ROUNDS_MAX_ADAPTATION } from '../../../match/src/stats/sideRounds';
import { isMapVariant, mapVariant, type MapVariant } from '@s2u/archive/mapNames';

export { matchRowId };

/**
 * MS-4 (the match stats plan, `docs/plans/2026-11-07-match-stats-tracking.md`; MS.R3, MS.R4, MS.R5, MS.R6; the spec's B2):
 * central's **intake of the match records** -- a host's `matchRecord` parts (`open` / `round` / `close`, MS-3's
 * `match/src/stats/matchRecord.ts`) kept as SCHEMA V9's rows (`ServiceStore.matchRows`), beside the results path and
 * never through it: the career record (`accounts.stats`, `applyMatch`) is the results worker's alone, and nothing here
 * reads or writes it. **Product track, an adaptation throughout** (OT.R53; OT.R27: the original keeps no match history,
 * research 155 §3); no value here is the original's.
 *
 * - **One transaction a part**: a part's every row commits together or not at all -- a body that does not read (the link
 *   checked only its envelope, `readMatchRecordPart`) is refused whole, the rows before it as they were.
 * - **Idempotent by (match id, part, round)** (the plan's review focus 2): an `open` whose row has its open's columns, a
 *   `round` whose round has its row, a `close` whose row has ended -- each a host's retry -- changes nothing (`seen`).
 * - **A part before its open** (review focus 1): the row made from the part's `match` identity, `reason 'pending'`, the
 *   open's columns NULL; the `open` fills them when it comes, the counts kept.
 * - **The reason** (the spec's B2), settled after each part: `pending` until the close; then `abandoned` (the close's
 *   `ended`), `cpu` (a seat `cpu:<n>`, MS.R3; LATER 1586 part (2): in split mode also a serial `SplitGame.bots` lists), `respawn` (central's own fact of the game at the open: `CentralGameFacts`;
 *   LATER 1796: `password` no longer -- a password game waits on the fold as any match, `MATCH_PRIVATE_SHOWN_ADAPTATION`), `underFive` (fewer than OT.R33's minimum of human seats at the start, by its start: four from the store's recorded cutoff, five before, `countsForLadderAt`, OWNER-QUEUE 25; the token's name is historical -- it began as five -- and is kept because the `matches.reason` CHECK in `serviceStore.ts` lists it, and renaming it is a store schema step), else
 *   `pending` until the results worker folds the match's hand-over (`ServiceStore.markMatchCounted`, `results.ts`), when
 *   `counted` is 1 and the reason cleared. A fold before the close is found in the ledger by the close
 *   (`MATCH_COUNTED_LEDGER_LOOKBACK_ADAPTATION`). A void keeps `void`.
 * - **The replays** (the spec's B2): the `replay` control message's row persisted, keyed `(host, id)` (the review's F1),
 *   a host's inventory kept whole at its last part and a revoked host's rows dropped (F3) (`HostedReplays.persistTo`;
 *   memory as before), each joined to its match within `REPLAY_JOIN_TOLERANCE_MS_ADAPTATION`, whichever comes first.
 * - **The ledger's verdict** (the review's F2, F4, F5): once a match has closed, the audit ledger's newest lines naming it
 *   (filtered in SQL) say counted, void, or an excluded result's limit (`players` underFive, `respawn`, `password`) --
 *   the fold's word over the record's where they disagree.
 * - **The writing host** (PR #753's Codex P1; the placement rule the controller's, 2026-11-08): a part is refused whole
 *   when its `match.room` is not its `game` as text (the match id, `<room>-<serial>-<startedAt>`, is the game's own);
 *   when central has a placement of the game (an ended one in the history too: `placedOn`, the split row's placement as
 *   `HostResults.whereRefusal` reads it) and it names another host; and when the match's row is another host's
 *   (`matches.host_id`, set by its first part) -- no host adds to, opens or closes another host's match, before or after
 *   its close.
 * - **The replay and the rounds by the host's own word** (PR #753's third pass): the open's or close's `replayId` joins the
 *   match to its replay file by one identity (P2-a; the timestamp join only the fallback for a host sending none); each
 *   seat's `roundsWon` / `roundsLost`, as the room counts them, stored as sent (P2-b; `countRounds` only the fallback).
 * - **A mid-match joiner** (PR #753's Codex P2): a round part's `joined` seats each seat first seen since the part before
 *   (its name and side, `joined_in_progress` 1), never one the open seated; `players_at_start` stays the open's.
 * - **Assists and damage** (LCM-6b; LCM.R4, the owner's "can we do assists??", 2026-11-09): a round part's seats'
 *   `assists` and `damage` added to the seat's, the close's totals' in their place (as kills); `damage` rounded to the
 *   nearest whole number at intake (`MATCH_DAMAGE_ROUNDING_ADAPTATION`, LCM.R15 (d)); a field absent is 0, and a part
 *   that carried assists marks the match `assists_tracked` (`MATCH_ASSISTS_TRACKED_ADAPTATION`). Per match only: never
 *   the career record nor the ladder.
 * - **The retention** (MS.R6): uncounted matches' events past `MATCH_EVENTS_UNCOUNTED_RETENTION_DAYS_ADAPTATION` deleted,
 *   their match and player rows kept -- swept at a close, at most every `MATCH_EVENTS_PRUNE_EVERY_MS_ADAPTATION`; WM-DATA
 *   task 4: their damage events (`match_damage`) swept with them.
 * - **A round's start tick and its damage events** (WM-DATA task 4, the MATCH-DATA lane's design item (d); schema `DATA_SCHEMA_VERSION`):
 *   a round part's optional `startTick`, `damageDropped` and `damage` (`MATCH_ROUND_DAMAGE_SHAPE_ADAPTATION`) kept as
 *   `match_rounds.start_tick` / `.damage_dropped` and rows of `match_damage` -- never rows of `match_events`, so the kill
 *   feed, the boards and the weapons never see them, and no new event kind (an unknown `kind` in `events` stays
 *   refused). A key absent (an old host): no damage row, the column NULL. A malformed one refuses the part whole, as a
 *   malformed event does.
 */

/** The spec's B2: a replay and a match joined when their starts (the room's own clocks) differ by at most this. */
export const REPLAY_JOIN_TOLERANCE_MS_ADAPTATION = 5_000;
/** MS.R6: uncounted matches' events kept this many days from the match's start; their match and player rows kept. */
export const MATCH_EVENTS_UNCOUNTED_RETENTION_DAYS_ADAPTATION = 30;
/** The prune's sweep: at a close, at most this often (an hour). */
export const MATCH_EVENTS_PRUNE_EVERY_MS_ADAPTATION = 3_600_000;
/**
 * WM-DATA task 4: the most damage events one round part's `damage` may carry -- the match side's cap (the design's
 * `MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION`, 1000, the oldest dropped and counted in `damageDropped`, as the events'
 * MS.R6), named here for central's intake until the match side's recorder exports it; then this one is that one imported,
 * as `MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION` is. A part over it is refused whole, as an `events` list over its cap is.
 */
export const MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION = 1000;

/**
 * WM-DATA task 4 (an adaptation; the shape the match side's round part sends, built after this): a round part's optional
 * keys, each read only when present --
 * `startTick?: number` (a count: the recorder's round start tick);
 * `damageDropped?: number` (a count: how many damage events the cap dropped, oldest first);
 * `damage?: { tick: number; attacker: RecordSeat | null; victim: RecordSeat; weapon: string; part: number; health: number }[]`
 * -- `tick` a count; `attacker` and `victim` encoded EXACTLY as a kill event's `killer` and `victim` (`MatchEvent`'s
 * `RecordSeat`: the account id as text, `cpu:<n>`, or `seat:<n>`; 1..32 characters; the attacker null where the room
 * names none); `weapon` text of at most 64 characters as a kill's `weapon` ('' allowed); `part` the hit part's number (a
 * count, never a kill's part word; 6 means a hit on several parts at once, "many parts" -- the match side's
 * `MATCH_DAMAGE_PART_MANY_ADAPTATION`, a page reads it so); `health` the health taken, a finite number at or above 0, stored as sent (never
 * rounded). At most `MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION` entries. Any entry off this shape refuses the part.
 */
export const MATCH_ROUND_DAMAGE_SHAPE_ADAPTATION = 'round part: startTick?, damageDropped? counts; damage?: { tick count; attacker seat|null; victim seat; weapon text<=64; part count; health finite>=0 }[] <= 1000, seats as a kill\'s; off shape refuses the part' as const;

/**
 * A close's look for a fold that came first: the audit ledger's newest lines read (each match's fold writes one line a
 * seat, beside every round's and the signals'); a fold older than these is not found, the row left `pending`.
 */
export const MATCH_COUNTED_LEDGER_LOOKBACK_ADAPTATION = 10_000;

/**
 * LCM-6b (LCM.R15 (d)): a seat's `damage` arrives as a fractional sum of health; each part's is rounded to the nearest
 * whole number (`Math.round`) at intake, before it is added or stored. A negative or non-finite one refuses the part.
 */
export const MATCH_DAMAGE_ROUNDING_ADAPTATION = 'damage: each part\'s fractional health sum rounded to the nearest whole number (Math.round) at intake' as const;
/**
 * LCM-6b: a match is `assists_tracked` once any part's seat (a round's `seats`, the close's `totals`) carried `assists`;
 * a host that sends none (before LCM-6a) leaves it 0 and its seats' assists and damage 0.
 */
export const MATCH_ASSISTS_TRACKED_ADAPTATION = 'assists_tracked: set once any part of the match carried assists; never cleared' as const;

/**
 * The batch review's F2: the host's `settings` kept by name and type -- `MatchRecordOpen['settings']`'s fields as our host
 * sends them (`match/src/game.ts`'s `settings()`), a finite number or a boolean each; any other key, and a known one of
 * another type, dropped. Central's own facts (`gameType`, `lobbyName`, `respawn`, `password`) are added beside them, never
 * taken from the host: a community host's extra keys are neither stored nor served, nor read by `matchReasonOf`.
 */
export const MATCH_SETTINGS_FIELDS: { readonly [K in keyof MatchRecordOpen['settings']]: 'number' | 'boolean' } = {
  roundSeconds: 'number', maxRounds: 'number', friendlyFire: 'boolean', maxPlayers: 'number', teamSize: 'number', eqLimit: 'number',
};

/**
 * DAY-VARIANT-STATS (product track, an adaptation; the owner's ruling "the Day variants are first maps everywhere"): a
 * match's map variant -- `variant` where it and the stem name a `MAP_VARIANTS` row (`mapVariant`), else
 * null. The intake keeps an open's that passes as `settings.variant` (the stem never changed); the stats routes and the
 * boards read a row's back through it (`statsApiHttp.ts`, `boards.ts`).
 */
export function matchVariantOf(map: string | null, variant: unknown): MapVariant | null {
  if (map === null || !isMapVariant(variant)) return null;
  return mapVariant(map, variant) ? variant : null;
}

/** The host's settings through `MATCH_SETTINGS_FIELDS`: each known field of its type, in the list's order; the rest dropped. */
export function hostSettingsOf(s: Record<string, unknown>): Record<string, number | boolean> {
  const out: Record<string, number | boolean> = {};
  for (const [k, type] of Object.entries(MATCH_SETTINGS_FIELDS)) {
    const v = s[k];
    if (type === 'number' ? typeof v === 'number' && Number.isFinite(v) : typeof v === 'boolean') out[k] = v as number | boolean;
  }
  return out;
}

/**
 * Central's own facts of a game (the lobby's record, `lobby.ts` `GameRecord`): its name and its rules; LCM-7: whether it
 * is an FF lobby (the 24/7 bot room, `ffLobby.ts`), absent read as not.
 */
export interface CentralGameFacts { lobbyName: string; respawn: boolean; password: boolean; ffLobby?: boolean }

/**
 * Central's facts of a game from the lobby's record (`RoomService.game`): its name, respawn as the lobby plays it (RulesSet
 * bit 1 under `respawnRules`, as the bridge's `rules`), whether it is private (`MATCH_PRIVATE_SECURITY_BITS_ADAPTATION`);
 * LCM-7: its FF flag (`RoomService.isFfLobby`, kept beside the game and never on its record), which the match's open
 * writes to `matches.ff_lobby` (`MATCH_FF_LOBBY_ADAPTATION`).
 */
/**
 * LCM-15 (an adaptation): a match's `password` fact is the game's SecurityLevel bit 0 (PlayerPassword) OR bit 1 (Closed),
 * the same test the public live view makes private by (`lobbyData.ts` `describeLobby`, `/api/live`). Since LATER 1796
 * (`MATCH_PRIVATE_SHOWN_ADAPTATION`) the fact only keeps a private game's own name off the public view
 * (`statsApiHttp.ts` `STATS_PRIVATE_LOBBY_NAME_ADAPTATION`); it no longer keeps its match out of the history or the routes.
 */
export const MATCH_PRIVATE_SECURITY_BITS_ADAPTATION = SECURITY_LEVEL.PlayerPassword | SECURITY_LEVEL.Closed;

/**
 * LATER 1796 PRIVATE-MATCHES-PUBLIC (product track, an adaptation; the owner's ruling, 2026-11-29): a private game (`MATCH_PRIVATE_SECURITY_BITS_ADAPTATION`) is shown and served as
 * a public one -- `/api/live` and its id-free card name its players, rounds and open match (`lobbyLinkHttp.ts`,
 * `liveLobbyCardOf`), and its match is listed and served as any other: the history route and channel (`MATCH_HISTORY_SQL`),
 * the match route and the post-match card (`statsApiHttp.ts` `publicMatchOf`), the matches lists. A match of unknown
 * privacy (`MATCH_CLOSE_PASSWORD_ADAPTATION`) is served too. Kept: the game stays locked (its password to join), its
 * password is never sent, its share id and invite never leave central, its game's name stays "Private match"; how the
 * ladder counts a password game is unchanged (`results.ts` `LADDER_PASSWORD_GAMES_PLACEHOLDER`, H86 call 2), and
 * `matchReasonOf` gives such a match no reason of its own -- it waits on the fold as any match. Withdrawn: LCM-15's rule
 * that the routes and the history never serve a game the live view hides, LCM-17's list filter, LINK.R4's counts-only card.
 */
export const MATCH_PRIVATE_SHOWN_ADAPTATION = "private games shown and served as public ones (the owner, 2026-11-29): players named live, matches listed; locked, password never sent, name 'Private match'; ladder unchanged" as const;

export function lobbyGameFacts(lobby: { game(id: number): GameRecord | null; isFfLobby?(id: number): boolean }, respawnRules: boolean): (id: number) => CentralGameFacts | null {
  return (id) => {
    const g = lobby.game(id);
    return g ? {
      lobbyName: g.gameName, respawn: respawnRules && (g.rulesSet & RULES_SET.AllowRespawn) !== 0, password: (g.securityLevel & MATCH_PRIVATE_SECURITY_BITS_ADAPTATION) !== 0,
      ffLobby: lobby.isFfLobby?.(id) === true,
    } : null;
  };
}

/**
 * HS-234 (OT.R268; product track, an adaptation): the most ended games whose facts central keeps in memory, the newest
 * ended. A host's record may wait through an outage and come after central ended its game: 1,024 is 128 full hosts' games
 * at once (`HOST_CAP_DEFAULT_ADAPTATION`, 8), a few hundred KB at most. Past it, and for a game that ended before this
 * process started, the facts are missing as before.
 */
export const ENDED_GAME_FACTS_MAX_ADAPTATION = 1_024;

/**
 * HS-234: `lobbyGameFacts`, and for a game the lobby has ended the facts it had at that moment (`RoomService.onGameEnding`,
 * which this takes), so an open or a close that comes after is written with its game's name, respawn and password, and an
 * FF lobby's match stays out of the history (`MATCH_FF_LOBBY_ADAPTATION`). One entry a game; a game here answers for itself.
 */
export function lastingGameFacts(
  lobby: { game(id: number): GameRecord | null; isFfLobby?(id: number): boolean; onGameEnding: ((mediusWorldId: number) => void) | null }, respawnRules: boolean,
): (id: number) => CentralGameFacts | null {
  const now = lobbyGameFacts(lobby, respawnRules);
  const ended = new Map<number, CentralGameFacts>();
  lobby.onGameEnding = (id) => {
    const facts = now(id);
    if (!facts) return;
    ended.delete(id);                                                    // ended again: the newest now
    ended.set(id, facts);
    if (ended.size > ENDED_GAME_FACTS_MAX_ADAPTATION) ended.delete(ended.keys().next().value!);
  };
  return (id) => now(id) ?? ended.get(id) ?? null;
}

/**
 * LCM-7 (an adaptation; LCM.R1, the design's Part 7): an FF lobby's match (the 24/7 bot room, `ffLobby.ts`'s system game)
 * is marked `matches.ff_lobby = 1` at its open from central's own record of the game (`CentralGameFacts.ffLobby`), so
 * the match history channel never posts it; a game central has no record of is not marked. LCM-13 (LCM.R17 (e)): the
 * close marks it too when central's record says FF then and the open did not (an open lost), and never clears a mark.
 */
/**
 * LCM-15 (an adaptation; LCM-13's FF mark at the close, the same way): a match whose settings carry no `password` fact
 * (its open lost, or central held no record of the game then) takes it at the close from central's record of the game
 * then; an open's fact is never overwritten. A match with no fact at all is of unknown privacy; since LATER 1796
 * (`MATCH_PRIVATE_SHOWN_ADAPTATION`) it is served and listed as any other, and the fact only hides a game's own name.
 */
export const MATCH_CLOSE_PASSWORD_ADAPTATION = "settings.password: the open's from central's record, else the close's from central's record then; none, privacy unknown (served as any match since LATER 1796)" as const;

export const MATCH_FF_LOBBY_ADAPTATION = "matches.ff_lobby: 1 when central's record of the game at the open, or at the close, is an FF lobby; never cleared; else 0" as const;

/** LATER 1586 part (2): `splitGame` read for its `bots` (the bot-match serials), before a part's transaction (`intake`). */
export type MatchRecordsStore = Pick<ServiceStore, 'matchRows' | 'putReplay' | 'dropReplays' | 'replaceHostReplays' | 'pruneMatchEvents' | 'ladderFourFromMs' | 'splitGame'>;

/** `HostedReplays.persistTo`'s port (`replays.ts`): a `replay` message's row, a host's swept ids, a host's inventory whole. */
export interface ReplaysPersist {
  replay(hostId: string, row: HostedReplayRow): void;
  gone(hostId: string, ids: readonly string[]): void;
  /** The host's rows replaced by `rows` (its inventory's last part); `[]` drops them all (a revoke). */
  inventory(hostId: string, rows: readonly HostedReplayRow[]): void;
}

export interface MatchRecordsOptions {
  store: MatchRecordsStore;
  /** Central's record of game `id` while it has one (the lobby's; HS-234: or had at the game's end, `lastingGameFacts`), else null. */
  game?: (id: number) => CentralGameFacts | null;
  /**
   * PR #753 P1: the host game `id` is placed on by central's placement history (`ServiceStore.splitGame`'s `placement`,
   * as `HostResults.whereRefusal` reads it; an ended one too), null when central has none; given, a part for a game
   * placed on another host is refused.
   * Absent (a test's intake), not checked.
   */
  placedOn?: (id: number) => string | null;
  /**
   * WM-3 (the region move; an adaptation): the region of host `hostId` as central's directory records it now, or null --
   * stored on a match when its first part is taken (`matches.region`, schema 11), so a later `host set-region` relabels
   * no past match. Absent (no split; a test's intake): none stored.
   */
  regionOf?: (hostId: string) => string | null;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
}

/** A part's outcome: its rows written, a retry that changed nothing, or refused whole (logged). */
export type MatchIntakeOutcome = 'written' | 'seen' | 'refused';

class Refused extends Error {}

const refuse = (why: string): never => { throw new Refused(why); };
const isText = (x: unknown, max = 256): x is string => typeof x === 'string' && x.length <= max;
const isInt = (x: unknown): x is number => Number.isSafeInteger(x);
const isCount = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const text = (x: unknown, what: string, max = 256): string => (isText(x, max) ? x : refuse(`${what}: not text`));
const int = (x: unknown, what: string): number => (isInt(x) ? x : refuse(`${what}: not a whole number`));
const count = (x: unknown, what: string): number => (isCount(x) ? x : refuse(`${what}: not a count`));
const seatOf = (x: unknown, what: string): string => (isText(x, 32) && x.length > 0 ? x : refuse(`${what}: not a seat`));
/** PR #753 P2-a: a record's replay id (the host's sidecar id), when it names one. */
const replayIdOf = (x: unknown): string | null => (x === undefined ? null : typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x) ? x : refuse('replayId'));
/** LCM-6b: a seat's assists (a count) and damage (rounded, `MATCH_DAMAGE_ROUNDING_ADAPTATION`); each absent is 0. */
const assistsDamageOf = (s: Record<string, unknown>, what: string): { assists: number; damage: number } => {
  const d = s['damage'];
  if (d !== undefined && !(typeof d === 'number' && Number.isFinite(d) && d >= 0 && Number.isSafeInteger(Math.round(d)))) refuse(`${what}.damage: not a damage`);
  return { assists: s['assists'] === undefined ? 0 : count(s['assists'], `${what}.assists`), damage: d === undefined ? 0 : Math.round(d as number) };
};
/** PR #753 P2-b: a seat's rounds won and lost as the host's room counts them, when it sends them (both, or neither); HS-041: each at most `SIDE_ROUNDS_MAX_ADAPTATION`. */
const roundCount = (x: unknown, what: string): number => (count(x, what) <= SIDE_ROUNDS_MAX_ADAPTATION ? x as number : refuse(`${what}: over ${SIDE_ROUNDS_MAX_ADAPTATION}`));
const roundsOf = (s: Record<string, unknown>, what: string): [number, number] | null =>
  (s['roundsWon'] === undefined && s['roundsLost'] === undefined ? null : [roundCount(s['roundsWon'], `${what}.roundsWon`), roundCount(s['roundsLost'], `${what}.roundsLost`)]);
const isCpu = (seat: string): boolean => seat.startsWith('cpu:');
/** A seat's account: the record's seat is the account id as text; a CPU's (`cpu:<n>`) and an unknown seat's (`seat:<n>`) none. */
const accountOf = (seat: string): number | null => (/^[1-9][0-9]{0,15}$/.test(seat) ? Number(seat) : null);
const arrayOf = (x: unknown, what: string, max: number): unknown[] => (Array.isArray(x) && x.length <= max ? x : refuse(`${what}: not a list`));
const objectOf = (x: unknown, what: string): Record<string, unknown> =>
  (typeof x === 'object' && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : refuse(`${what}: not an object`));

/**
 * A close's block for a seat as `match_players` counts it (the `MatchBlock`'s fields; escortees brought out its rescues),
 * with LCM-6b's assists and damage, which are the recorder's own beside the block, never in it.
 */
function countsOf(b: Record<string, unknown>, playedMs: number, ad: { assists: number; damage: number }): MatchPlayerCounts {
  const n = (k: keyof MatchBlock): number => int(b[k], `block.${k}`);
  return {
    playedMs, kills: n('kills'), deaths: n('deaths'), suicides: n('suicides'), teamKills: n('teamKills'), headShots: n('headShots'), hits: n('hits'),
    shots: n('shots'), score: n('score'), bombsPlanted: n('bombsPlanted'), bombsDefused: n('bombsDefused'), rescues: n('escorteesBroughtOut'),
    assists: ad.assists, damage: ad.damage,
  };
}

/**
 * The reason of a row not counted (the spec's B2), from what the row and its seats hold now; `fourFromMs` is the store's
 * recorded four-human cutoff (`ServiceStore.ladderFourFromMs`, OWNER-QUEUE 25). LATER 1586 part (2) (product track, an
 * operator's record; no rule changed): `botMatch` -- the game's split row lists the match's serial as a bot match
 * (`SplitGame.bots`) -- reads `cpu` with no CPU seated, after `abandoned` as a CPU seat does; absent, false.
 */
export function matchReasonOf(m: MatchRow, players: readonly MatchPlayerRow[], fourFromMs: number, botMatch = false): MatchReason {
  if (m.ended === null) return 'pending';
  if (m.ended === 'abandoned') return 'abandoned';
  if (botMatch || players.some((p) => isCpu(p.seat))) return 'cpu';
  if (m.map === null) return 'pending';                                  // the open not come: its facts unknown
  if (m.settings?.['respawn'] === true) return 'respawn';
  if (!countsForLadderAt(m.playersAtStart ?? 0, m.startedAt, fourFromMs)) return 'underFive';   // historical token name: below the minimum (now four); kept for the CHECK constraint and stored rows
  return 'pending';                                                      // the results worker's fold to come
}

export class MatchRecords {
  /** The control link's hook (`CentralLinkOptions.matchRecords`): given, the welcome says `matchRecords: true`. */
  readonly link: LinkMatchRecords;
  /** `HostedReplays.persistTo`'s port: the `replay` message's row persisted and joined; a host's swept ids deleted. */
  readonly replays: ReplaysPersist;
  private readonly now: () => number;
  private prunedAt: number | null = null;
  /** DAY-VARIANT-STATS: the map and variant pairs already logged as dropped (`variantOf`), so each is logged once. */
  private readonly variantsDropped = new Set<string>();

  constructor(private readonly o: MatchRecordsOptions) {
    this.now = o.now ?? Date.now;
    this.link = { matchRecord: (hostId: string, part: MatchRecordIn) => { this.intake(part, hostId); } };
    this.replays = {
      replay: (hostId, row) => this.persistReplay(hostId, row),
      gone: (hostId, ids) => {
        try { this.o.store.dropReplays(hostId, ids); } catch (e) { this.log({ level: 'error', msg: 'hosted replays gone not deleted from the store', hostId, error: String(e) }); }
      },
      // the review's F3: a host's inventory whole (its last part), and a revoked host's rows dropped (`[]`)
      inventory: (hostId, rows) => {
        try {
          this.o.store.replaceHostReplays(hostId, rows.map((r) => this.replayIn(hostId, r)).filter((r): r is ReplayRowIn => r !== null), REPLAY_JOIN_TOLERANCE_MS_ADAPTATION);
        } catch (e) {
          this.log({ level: 'error', msg: 'a hosted replays inventory not persisted', hostId, rows: rows.length, error: String(e) });
        }
      },
    };
  }

  /** One part, in one transaction; never throws (a refusal is logged and answered). */
  intake(part: MatchRecordIn, hostId: string): MatchIntakeOutcome {
    let out: MatchIntakeOutcome;
    try {
      // PR #753 P1: a game central placed (`placedOn`, the history `HostResults.whereRefusal` reads) on another host is
      // refused -- read outside the part's
      // transaction, which binds the match to its first writer (`host_id`)
      const placed = this.o.placedOn?.(part.game) ?? null;
      if (placed !== null && placed !== hostId) refuse('its game placed on another host');
      const botMatch = this.botMatch(part, hostId);                      // LATER 1586 part (2): read before the transaction too
      out = this.o.store.matchRows((w) => this.write(w, part as unknown as Record<string, unknown>, hostId, botMatch));
    } catch (e) {
      this.log({ level: 'warn', msg: 'a match record refused', hostId, game: part.game, part: part.part, why: e instanceof Error ? e.message : String(e) });
      return 'refused';
    }
    if (part.part === 'close' && (this.prunedAt === null || this.now() - this.prunedAt >= MATCH_EVENTS_PRUNE_EVERY_MS_ADAPTATION)) this.prune();
    return out;
  }

  /**
   * LATER 1586 part (2) (product track, an operator's record; no rule changed): whether the game's split row lists the
   * part's match serial as a bot match (`SplitGame.bots`: the live report's `unranked` -> `Placement.noteBots` ->
   * `noteBotMatch`), whose results central refuses (`hostResults.ts`, `bots`). Split mode only: a game with no split row
   * (bridge mode, an FF, Forge or unplaced game) reads false and its reason stays the CPU-seat reading. Read outside the
   * part's transaction, as `placedOn` is (`splitGame` inside it would open a second connection and may wait on its own
   * write); an id the store refuses, or a store failure, reads false (logged) -- the label never refuses a part.
   */
  private botMatch(part: MatchRecordIn, hostId: string): boolean {
    const game = part.game, serial = (part.match as { serial?: unknown } | undefined)?.serial;
    if (!Number.isSafeInteger(game) || game < 1 || typeof serial !== 'number') return false;
    try {
      return this.o.store.splitGame(game)?.bots?.includes(serial) === true;
    } catch (e) {
      this.log({ level: 'error', msg: 'a match record\'s bot-match flag not read', hostId, game, error: String(e) });
      return false;
    }
  }

  /** The retention's sweep now (MS.R6): answers the rows deleted, events and (WM-DATA task 4) damage events (0 when the store fails, logged). */
  prune(): number {
    const at = this.now();
    this.prunedAt = at;
    try {
      // WM-DATA task 4 (the review's fold): the events and the damage events counted apart in the log
      const { events, damage } = this.o.store.pruneMatchEvents(at - MATCH_EVENTS_UNCOUNTED_RETENTION_DAYS_ADAPTATION * 86_400_000);
      if (events + damage > 0) this.log({ level: 'info', msg: 'uncounted matches\' events and damage events pruned', events, damage });
      return events + damage;
    } catch (e) {
      this.log({ level: 'error', msg: 'uncounted matches\' events not pruned', error: String(e) });
      return 0;
    }
  }

  private log(line: Record<string, unknown>): void {
    this.o.log?.(line);
  }

  /** A hosted replay's row as the store keeps it (its times as ms); null for a time not of the server's form (never: the link read it). */
  private replayIn(hostId: string, row: HostedReplayRow): ReplayRowIn | null {
    const startedAt = isoMs(row.startedAt), endedAt = isoMs(row.endedAt);
    if (startedAt === null || endedAt === null) return null;
    return {
      id: row.id, host: hostId, room: row.room, startedAt, endedAt, map: row.map, rules: row.rules, ticks: row.ticks, players: row.players,
      ...(row.variant === 'xmas' ? { variant: row.variant } : {}),
      ...(row.result !== undefined ? { result: row.result } : {}),
      accounts: row.accounts,                                             // lane NAMES: read for the relabel, never stored
    };
  }

  private persistReplay(hostId: string, row: HostedReplayRow): void {
    const r = this.replayIn(hostId, row);
    if (!r) return;
    try {
      this.o.store.putReplay(r, REPLAY_JOIN_TOLERANCE_MS_ADAPTATION);
    } catch (e) {
      this.log({ level: 'error', msg: 'a hosted replay not persisted', hostId, id: row.id, error: String(e) });
    }
  }

  private write(w: MatchRowsTx, p: Record<string, unknown>, hostId: string, botMatch: boolean): MatchIntakeOutcome {
    const match = objectOf(p['match'], 'match');
    const key = { room: text(match['room'], 'match.room', 32), serial: count(match['serial'], 'match.serial'), startedAt: count(match['startedAt'], 'match.startedAt') };
    // PR #753 P1: the match is its game's (`matchId()`: `<room>-<serial>-<startedAt>`, the room the game id as text), and
    // an existing match this host's own (its game's placement is read before the transaction: `intake`)
    const game = int(p['game'], 'game');
    if (key.room !== String(game)) refuse('match.room is not its game');
    const id = matchRowId(key);
    w.ensureMatch(id, key, hostId, this.o.regionOf?.(hostId) ?? null);   // WM-3: the region kept on the match, at its first part
    if (w.match(id)!.hostId !== hostId) refuse('a match of another host');
    const late = p['part'] === 'round' && w.match(id)!.ended !== null;   // HS-234: a round after its match's close
    const out = p['part'] === 'open' ? this.open(w, id, p) : p['part'] === 'round' ? this.round(w, id, p, late) : p['part'] === 'close' ? this.close(w, id, p) : refuse('part');
    if (out === 'seen') return out;
    if (!late) w.countRounds(id);
    this.settle(w, id, key, botMatch);
    return out;
  }

  private open(w: MatchRowsTx, id: string, p: Record<string, unknown>): MatchIntakeOutcome {
    if (w.match(id)!.map !== null) return 'seen';
    const settings = objectOf(p['settings'], 'settings');
    const seats = arrayOf(p['seats'], 'seats', 64).map((x, i) => {
      const s = objectOf(x, `seats[${i}]`);
      if (typeof s['joinedInProgress'] !== 'boolean') refuse(`seats[${i}].joinedInProgress`);
      return { seat: seatOf(s['seat'], `seats[${i}].seat`), name: text(s['name'], `seats[${i}].name`, 64), side: int(s['side'], `seats[${i}].side`), joinedInProgress: s['joinedInProgress'] as boolean };
    });
    const game = int(p['game'], 'game');
    const facts = this.o.game?.(game) ?? null;
    const lobbyName = text(p['lobbyName'], 'lobbyName', 64);
    const host = text(p['host'], 'host', 32), map = text(p['map'], 'map', 16);   // the refusals' order as before
    const variant = this.variantOf(map, p['variant']);
    w.openMatch(id, {
      host, map, mode: text(p['mode'], 'mode', 32), playersAtStart: seats.filter((s) => !isCpu(s.seat)).length,
      // the host does not know the lobby's name (MS-3: '' on the host): central's own record names it, and its rules
      // the batch review's F2: the host's settings by the whitelist; respawn and password only from central's record
      settings: { ...hostSettingsOf(settings), gameType: int(p['gameType'], 'gameType'), lobbyName: lobbyName !== '' ? lobbyName : facts?.lobbyName ?? '',
        ...(facts ? { respawn: facts.respawn, password: facts.password } : {}), ...(variant !== null ? { variant } : {}) },
      ffLobby: facts?.ffLobby === true,                                   // LCM-7: MATCH_FF_LOBBY_ADAPTATION
      openedAt: this.now(),                                               // LCM-18a: MATCH_OPENED_AT_ADAPTATION, central's clock
    });
    for (const s of seats) w.seatPlayer(id, s.seat, { account: accountOf(s.seat), name: s.name, side: s.side, joinedInProgress: s.joinedInProgress });
    // PR #753 P2-a: the replay the open names (the file open at round 1), else the timestamp join -- the fallback
    const replayId = replayIdOf(p['replayId']);
    if (replayId !== null) w.setReplay(id, replayId); else w.joinReplay(id, REPLAY_JOIN_TOLERANCE_MS_ADAPTATION);
    return 'written';
  }

  /**
   * DAY-VARIANT-STATS: an open's `variant` through `matchVariantOf`; one that names no `MAP_VARIANTS` row with the stem is
   * dropped (the part still kept), logged once for each map and variant pair.
   */
  private variantOf(map: string, variant: unknown): MapVariant | null {
    if (variant === undefined) return null;
    const kept = matchVariantOf(map, variant);
    if (kept === null) {
      const key = `${map}|${String(variant)}`;
      if (!this.variantsDropped.has(key)) {
        this.variantsDropped.add(key);
        this.log({ level: 'warn', msg: 'a match record\'s variant dropped', map, variant: typeof variant === 'string' ? variant.slice(0, 16) : String(variant).slice(0, 16) });
      }
    }
    return kept;
  }

  /**
   * A round's row, its joiners, its seats' counts, its events and its damage. HS-234: `late`, the match has its close --
   * a host sent again a round the store had refused: the close's totals hold that round already, so nothing is added to
   * the seats' counts nor written over their rounds won and lost (`write` makes no count of them again either).
   */
  private round(w: MatchRowsTx, id: string, p: Record<string, unknown>, late: boolean): MatchIntakeOutcome {
    const round = count(p['round'], 'round');
    if (w.hasRound(id, round)) return 'seen';
    const winner = p['winner'] === null ? null : int(p['winner'], 'winner');
    // WM-DATA task 4 (MATCH_ROUND_DAMAGE_SHAPE_ADAPTATION): the start tick and the dropped count, when the part carries them
    const startTick = p['startTick'] === undefined ? undefined : count(p['startTick'], 'startTick');
    const damageDropped = p['damageDropped'] === undefined ? undefined : count(p['damageDropped'], 'damageDropped');
    w.addRound(id, { round, winner, reason: text(p['reason'], 'reason', 32), ms: count(p['ms'], 'ms'),
      ...(startTick !== undefined ? { startTick } : {}), ...(damageDropped !== undefined ? { damageDropped } : {}) });
    // PR #753 P2: the seats first seen since the part before, seated now -- never over a seat the open (or an earlier
    // joined) named; `players_at_start` is the open's and stays
    const seated = new Set(w.players(id).filter((x) => x.name !== '').map((x) => x.seat));
    arrayOf(p['joined'] ?? [], 'joined', 64).forEach((x, i) => {
      const s = objectOf(x, `joined[${i}]`);
      if (s['joinedInProgress'] !== true) refuse(`joined[${i}].joinedInProgress`);
      const seat = seatOf(s['seat'], `joined[${i}].seat`), name = text(s['name'], `joined[${i}].name`, 64), side = int(s['side'], `joined[${i}].side`);
      if (!seated.has(seat)) w.seatPlayer(id, seat, { account: accountOf(seat), name, side, joinedInProgress: true });
    });
    arrayOf(p['seats'], 'seats', 64).forEach((x, i) => {
      const s = objectOf(x, `seats[${i}]`);
      const seat = seatOf(s['seat'], `seats[${i}].seat`);
      // LCM-6b: its assists and damage added beside the counts (absent, 0); a seat that carried assists marks the match
      const counts = { kills: int(s['kills'], 'kills'), deaths: int(s['deaths'], 'deaths'), score: int(s['score'], 'score'), rescues: int(s['rescued'], 'rescued'), ...assistsDamageOf(s, `seats[${i}]`) };
      const rounds = roundsOf(s, `seats[${i}]`);                          // PR #753 P2-b: the room's own, its latest kept
      if (late) return;                                                   // HS-234: read, so a malformed one is refused, and not added
      w.addRoundCounts(id, seat, accountOf(seat), counts);
      if (s['assists'] !== undefined) w.markAssistsTracked(id);
      if (rounds) w.setRounds(id, seat, accountOf(seat), rounds[0], rounds[1]);
    });
    arrayOf(p['events'], 'events', MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION).forEach((x, seq) => {
      const e = objectOf(x, `events[${seq}]`);
      const tick = count(e['tick'], `events[${seq}].tick`);
      const who = (v: unknown, what: string): string | null => (v === null ? null : seatOf(v, what));
      if (e['kind'] === 'kill') {
        w.addEvent(id, { round, seq, tick, kind: 'kill', actor: who(e['killer'], 'killer'), target: seatOf(e['victim'], 'victim'),
          weapon: text(e['weapon'], 'weapon', 64), part: text(e['part'], 'part', 16), how: text(e['how'], 'how', 32) });
      } else if (e['kind'] === 'objective') {
        w.addEvent(id, { round, seq, tick, kind: text(e['what'], 'what', 32), actor: who(e['actor'], 'actor'), target: null, weapon: null, part: null, how: null });
      } else refuse(`events[${seq}].kind`);
    });
    // WM-DATA task 4: the damage events, their own key and table -- never rows of match_events (the kill feed, the boards)
    if (p['damage'] !== undefined) {
      arrayOf(p['damage'], 'damage', MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION).forEach((x, seq) => {
        const d = objectOf(x, `damage[${seq}]`);
        const health = d['health'];
        if (!(typeof health === 'number' && Number.isFinite(health) && health >= 0)) refuse(`damage[${seq}].health: not a health`);
        w.addDamage(id, {
          round, seq, tick: count(d['tick'], `damage[${seq}].tick`), attacker: d['attacker'] === null ? null : seatOf(d['attacker'], `damage[${seq}].attacker`),
          victim: seatOf(d['victim'], `damage[${seq}].victim`), weapon: text(d['weapon'], `damage[${seq}].weapon`, 64), part: count(d['part'], `damage[${seq}].part`),
          health: health as number,
        });
      });
    }
    return 'written';
  }

  private close(w: MatchRowsTx, id: string, p: Record<string, unknown>): MatchIntakeOutcome {
    if (w.match(id)!.ended !== null) return 'seen';
    const ended: 'complete' | 'abandoned' = p['ended'] === 'complete' || p['ended'] === 'abandoned' ? p['ended'] : refuse('ended');
    w.settle(id, { ended, endedAt: count(p['endedAt'], 'endedAt') });
    // LCM-13 (MATCH_FF_LOBBY_ADAPTATION): an FF lobby's match the open did not mark (its open lost) marked from the game's facts now
    const facts = this.o.game?.(int(p['game'], 'game')) ?? null;
    if (facts?.ffLobby === true) w.markFfLobby(id);
    // LCM-15 (MATCH_CLOSE_PASSWORD_ADAPTATION): the password fact the open did not write (lost, or no record then), from the game's facts now
    if (facts) w.markPasswordIfUnknown(id, facts.password);
    const replayId = replayIdOf(p['replayId']);                          // PR #753 P2-a: the file the match was recorded in
    if (replayId !== null) w.setReplay(id, replayId);
    arrayOf(p['totals'], 'totals', 64).forEach((x, i) => {
      const t = objectOf(x, `totals[${i}]`);
      const seat = seatOf(t['seat'], `totals[${i}].seat`);
      // LCM-6b: the close's assists and damage replace the rounds' sums, as its kills do (absent, 0)
      w.setTotals(id, seat, accountOf(seat), countsOf(objectOf(t['block'], `totals[${i}].block`), count(t['playedMs'], `totals[${i}].playedMs`), assistsDamageOf(t, `totals[${i}]`)));
      if (t['assists'] !== undefined) w.markAssistsTracked(id);
      const rounds = roundsOf(t, `totals[${i}]`);                         // PR #753 P2-b: the room's own at the match's end
      if (rounds) w.setRounds(id, seat, accountOf(seat), rounds[0], rounds[1]);
    });
    return 'written';
  }

  /** The row's state after a part: the ledger's verdict when it has one (counted, void, a limit), else the record's reason. */
  private settle(w: MatchRowsTx, id: string, key: { room: string; serial: number; startedAt: number }, botMatch: boolean): void {
    const m = w.match(id)!;
    if (m.counted || m.reason === 'void') return;                        // LATER 1586 part (2): a fold or a void before the bot flag
    const room = /^[1-9][0-9]{0,15}$/.test(key.room) ? Number(key.room) : null;
    // the review's F2/F4/F5: the ledger's verdict, read once (filtered in SQL): its fold counted it, a void took it out, or
    // a limit excluded it -- the fold's own reason where it and the record disagree (seat:<n> seats, the lobby's rules bits)
    const verdict = m.ended !== null && room !== null ? w.ledgerVerdict({ room, serial: key.serial, startedAt: key.startedAt }, MATCH_COUNTED_LEDGER_LOOKBACK_ADAPTATION) : null;
    if (verdict === 'counted') { w.settle(id, { counted: true, reason: null }); return; }
    const own = matchReasonOf(m, w.players(id), this.o.store.ladderFourFromMs(), botMatch);   // OWNER-QUEUE 25; LATER 1586 part (2)
    // the re-review: a void always wins; a limit only over pending or another limit -- never over abandoned or cpu
    const reason = verdict === 'void' ? 'void' : verdict !== null && own !== 'abandoned' && own !== 'cpu' ? verdict : own;
    if (reason !== m.reason) w.settle(id, { reason });
  }
}
