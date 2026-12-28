import { isMapVariant, type MapVariant } from '@s2u/archive/mapNames';
import type { ServerEvent } from '../../../viewer/src/sim';
import { TICK_HZ, type MatchStats, type ScoreRow } from '../../../viewer/src/net/protocol';
import { DEATH_CAUSE } from '../../../viewer/src/net/deaths';
import { PARTS } from '../../../viewer/src/net/damage';
import { BOMB_STATE } from '../../../viewer/src/net/objective';
import type { RoomRecorder } from '../replay/recorder';
import type { RoundOverReport } from '../room';
import type { MatchBlock } from './accountStats';
import type { HandOver, RoomMatchResult, RoomRoundResult } from './roomResults';

/**
 * MS-3 (the match stats plan, `docs/plans/2026-11-07-match-stats-tracking.md`; MS.R3, MS.R4, MS.R6): the **match record**
 * -- one match told to central in three kinds of part, `open` / `round` / `close`, beside the results path and never
 * through it (`HandOver`, `ResultGame`, BTL.R10 and `handOverOf`'s no-account rule are untouched, MS.R4). Every match is
 * recorded -- counted, respawn, under the minimum (the token underFive), password, with CPUs (MS.R3) -- and sent only when central's hello advertised
 * `matchRecords: true` (the process told so at its start, `game.ts`).
 *
 * **Product track, an adaptation throughout** (OT.R53; OT.R27: the original has no match history, research 155 §3): it
 * observes the room's broadcast stream as the replay recorder does (`RoomRecorder`: `event`, `matchReset`; the room's
 * bytes to its connections are the same with it on, PT.R2) and the game's own round hooks (`onRoundStart`,
 * `onRoundOver`); it changes nothing the room does, and no value here is the original's.
 *
 * What it reads, by the room's broadcast (`viewer/src/net/protocol.ts` `ServerEvent`):
 * - `roundStart` -- a round's start tick; round 1 a match's (its counters from zero).
 * - `kill` -- a kill (`room.ts` `kill`'s broadcast: killer, victim, weapon, how, cause); a hostage's (`victimKind
 *   'hostage'`) is the objective `hostageKilled`, its actor the killer.
 * - `bomb` -- the bomb's state transitions (`BOMB_STATE`): to planted (actor the planter), defused (the defuser),
 *   detonated (the planter); a re-sent wire is no transition.
 * - `hostageState` -- a hostage's AI into rescued (0x11), its actor the rescuer; `escort` 'extracted', no actor.
 * - `eliminated`, `timedOut`, `timeExpired` -- the round's reason (`MATCH_ROUND_REASONS_ADAPTATION`).
 * - `roundOver` -- the round's winner and each seat's match counters (`MatchStats`); `score` -- each seat's match and
 *   round rows (`ScoreRow`), and the CPU mark (`bot`, FBA.R12).
 */

/** MS.R6: the most events one round's part carries; past it the oldest are dropped and `eventsDropped` says how many. */
export const MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION = 500;

/**
 * LCM-6a (a product adaptation; the original keeps none): the least health an enemy
 * must have taken from a victim in one life for an assist at that victim's death -- any health at all.
 */
export const ASSIST_MIN_DAMAGE_ADAPTATION = 1;

/**
 * WM-DATA task 4 (the MATCH-DATA lane's design item (d); product track, an adaptation): the most damage events one
 * round's part carries; past it the oldest are dropped and `damageDropped` says how many (as the events', MS.R6).
 * Central's intake refuses a part over it (`central/src/stats/matchRecords.ts`, its own copy until it imports this one).
 */
export const MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION = 1000;

/**
 * WM-DATA task 4 (an adaptation): a damage event's `part` where the room's hit names no one part -- a blast's or a
 * volley's fragments (the combat report's `part` null, its `hitLocations` many): one past the last part (`PARTS`), so
 * every event is a count as central requires and none is given a part it did not strike.
 */
export const MATCH_DAMAGE_PART_MANY_ADAPTATION = PARTS;

/**
 * WM-DATA task 4 (an adaptation): the most bytes (UTF-8, serialised) a round part this recorder builds may take -- the
 * record's own bound, 256 KiB less 4 KiB, kept under the two bounds it travels through: the supervisor's pipe
 * (`pipe.ts` `PIPE_MATCH_RECORD_MAX_BYTES`, `parseUp` refuses a part past it) and the host's link to central
 * (`host/src/link.ts` `CONTROL_MAX_MESSAGE_BYTES`, its envelope `{ v, ...part }` a few bytes more). Neither is imported
 * here; `test/matchRecordDamage.test.ts` pins
 * this under both with margin. A part past it drops its oldest damage events until it fits, each counted in
 * `damageDropped` -- a reader sees the count, never a silent cut.
 */
export const MATCH_ROUND_PART_BYTES_MAX_ADAPTATION = 258_048;

/** A seat in the record: the account id as a string, or `cpu:<n>` for a CPU (its seat id in the room). */
export type RecordSeat = string;

/** The match's identity, as the results' `mark.match` names it (`MatchId`): the game's id as text, the room's serial and start. */
export interface MatchRecordId { room: string; serial: number; startedAt: number }

export interface MatchRecordOpen {
  t: 'matchRecord'; part: 'open'; game: number; match: MatchRecordId;
  map: string; mode: string; gameType: number;
  settings: { roundSeconds: number; maxRounds: number; friendlyFire: boolean; maxPlayers: number; teamSize: number; eqLimit: number };
  lobbyName: string; host: string;
  seats: { seat: RecordSeat; name: string; side: number; joinedInProgress: boolean }[];
  /**
   * PR #753's third pass P2-a: the id of the server's replay file open at round 1 (`RoomRecorder.replayId`; the first
   * match's file opens in the lobby) -- the match and its replay by one identity, never by their starts. Absent when none
   * is open (no `REPLAYS_DIR`, or the next match's file not yet opened: then the close names it). Additive.
   */
  replayId?: string;
  /**
   * DAY-VARIANT-STATS (product track; the owner's ruling "the Day variants are first maps everywhere"): the room's map
   * variant (`RoomOptions.variant`, DAY-7b) beside `map`, which stays the stem; absent for a plain room. Additive: central
   * keeps it as `settings.variant` only for a `MAP_VARIANTS` pair (`central/src/stats/matchRecords.ts`).
   */
  variant?: MapVariant;
}
export interface MatchRecordRound {
  t: 'matchRecord'; part: 'round'; game: number; match: MatchRecordOpen['match'];
  round: number; winner: number | null; reason: string; ms: number;
  /**
   * WM-DATA task 4: the round's start tick (the stream's `roundStart` tick, `roundStartTick`), for the EVENTS tab's
   * "+mm:ss into the round"; and its damage events (`MatchDamage`, oldest first) with `damageDropped`, how many the cap
   * (`MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION`) or the byte bound (`MATCH_ROUND_PART_BYTES_MAX_ADAPTATION`) cut,
   * oldest first. This recorder always sets all three (`damage` [] and `damageDropped` 0 when none): central keeps an
   * absent key NULL, an old host's "not recorded", apart from a new host's "none". Optional on the wire (additive; an
   * older central ignores them). The shape is central's `MATCH_ROUND_DAMAGE_SHAPE_ADAPTATION` (agent/wm-data-store).
   */
  startTick?: number;
  damage?: MatchDamage[]; damageDropped?: number;
  /**
   * PR #753's third pass P2-b: `roundsWon` / `roundsLost`, the seat's rounds as the room counts them at this round's end
   * (`room.ts`'s round end, SEAT_ROUNDS_READING: a seat at the end that played the round -- no classic ghost, no leaver).
   * LCM-6a: `assists` and `damage`, this round's (`MatchRecorder.combatApplied`, the room's `onCombatApplied` observer):
   * the health the seat's applied hits took from enemies, and its assists at enemies' deaths. Always set by this
   * recorder; optional on the wire, as an older host's part carries neither (additive). A seat gone from the rows by the
   * round's end with assists or damage in it is named too, its counts zero (gap C of the assists-everywhere batch).
   */
  seats: { seat: RecordSeat; kills: number; deaths: number; score: number; rescued: number; roundsWon?: number; roundsLost?: number; assists?: number; damage?: number }[];
  events: MatchEvent[]; eventsDropped: number;
  /**
   * PR #753's Codex P2: each seat first seen since the part before (a mid-match joiner, absent from the open's `seats`),
   * in the open's seat shape, `joinedInProgress` true; absent when none (the part's bytes as before). Additive: the link
   * and the pipe read only the envelope (protocol 7 kept).
   */
  joined?: { seat: RecordSeat; name: string; side: number; joinedInProgress: true }[];
}
export interface MatchRecordClose {
  t: 'matchRecord'; part: 'close'; game: number; match: MatchRecordOpen['match'];
  ended: 'complete' | 'abandoned'; endedAt: number;
  /**
   * PR #753 P2-b: each seat's rounds won and lost -- the room's own (`RoomMatchSeat`) when it handed a result, else the
   * stream's count.
   * LCM-6a: `assists` and `damage`, the match's -- the recorder's own count, never in `block` (the career's); optional on the
   * wire as the round's.
   */
  totals: { seat: RecordSeat; block: MatchBlock; playedMs: number; roundsWon?: number; roundsLost?: number; assists?: number; damage?: number }[];
  /** PR #753 P2-a: the replay file the match was recorded in (the last one open while it was), absent when none. Additive. */
  replayId?: string;
}
export type MatchRecordPart = MatchRecordOpen | MatchRecordRound | MatchRecordClose;

/**
 * WM-DATA task 4: one applied enemy hit that took health -- the room's tick, the attacker and the victim as a kill names
 * its killer and victim (`seatOf`), the weapon as the kill names it (at most 64 characters), the struck part's number
 * (`./damage` `PART`, or `MATCH_DAMAGE_PART_MANY_ADAPTATION`), the health taken as the room counted it (never rounded).
 * The attacker is null where none is named (the room's observer always names one; the shape is central's).
 */
export interface MatchDamage { tick: number; attacker: RecordSeat | null; victim: RecordSeat; weapon: string; part: number; health: number }

/** A kill's `killer` is null where the room names none (a fall, the world, an orphaned grenade: `kill`'s `killer: null`). */
export type MatchEvent =
  | { kind: 'kill'; tick: number; killer: RecordSeat | null; victim: RecordSeat; weapon: string; part: string; how: string }
  | { kind: 'objective'; tick: number; what: 'planted' | 'defused' | 'detonated' | 'rescued' | 'hostageKilled' | 'extracted'; actor: RecordSeat | null };

/**
 * The record's names for the game types (missionlist TYPE, as central's `lobbyCard.ts` `TYPE_WORDS` names them); a type
 * off the list is `UNKNOWN`.
 */
export const MATCH_MODE_NAMES_ADAPTATION: Readonly<Record<number, string>> = { 1: 'BREACH', 2: 'DEMOLITION', 3: 'ESCORT', 4: 'EXTRACTION', 5: 'SUPPRESSION' };

/**
 * A kill's hit part as the record names it, from the kill's death cause (`DEATH_CAUSE`, the actor's +0xfb0; a head
 * hit's cause is 3, `room.ts` `kill`'s headshot count): the broadcast carries the cause, not the part number.
 */
export const MATCH_KILL_PART_OF_CAUSE_ADAPTATION: Readonly<Record<number, string>> = {
  [DEATH_CAUSE.HEADSHOT]: 'head', [DEATH_CAUSE.BULLET]: 'body', [DEATH_CAUSE.BLAST]: 'blast', [DEATH_CAUSE.FALL]: 'fall', [DEATH_CAUSE.CLEANUP]: 'cleanup',
};

/**
 * A round's `reason` (the record's words): the last deciding broadcast of the round -- `eliminated` its own reason
 * (`elimination`, `rescue`, `hostageKills`), `timedOut` 'timeout', the bomb 'defused' / 'detonated', `timeExpired` 'time'
 * -- else 'draw' with no winner and 'points' with one (respawn's), and 'emptied' for a round a leave emptied a side of.
 */
export const MATCH_ROUND_REASONS_ADAPTATION = ['elimination', 'rescue', 'hostageKills', 'timeout', 'defused', 'detonated', 'time', 'draw', 'points', 'emptied'] as const;

/** A side as the record numbers it: the room's `sideOf` (`room.ts`: SEALs 0, Terrorists 1). */
export const sideNumber = (team: 'seal' | 'terrorist'): number => (team === 'seal' ? 0 : 1);

/** DAY-VARIANT-STATS: the open's `variant`, absent for a plain room. */
const variantOf = (v: MapVariant | null): { variant?: MapVariant } => (isMapVariant(v) ? { variant: v } : {});

/** What the recorder asks of the game it records (`game.ts` `matchSource`; a test's fake). */
export interface RoomStreamSource {
  /** The game's id (`handOver.roomId`, `MatchId.room`). */
  readonly game: number;
  /** The room's match now (`Room.currentMatch()`): its serial and start. */
  match(): { serial: number; startedAt: number };
  map(): string;
  /** DAY-VARIANT-STATS: the room's map variant (`RoomOptions.variant`), or null for a plain room; absent, none. */
  variant?(): MapVariant | null;
  gameType(): number;
  settings(): MatchRecordOpen['settings'];
  lobbyName(): string;
  host(): string;
  /** A seat's account as text, or null for none; a CPU is told by the stream's own mark (`bot`), never here. */
  accountOf(id: number): string | null;
  /** The players seated now (the lobby's, in join order). */
  seats(): { id: number; name: string; team: 'seal' | 'terrorist'; bot?: boolean }[];
  /** Whether a seat's player was gone before the match started and isn't back (`Room.goneSinceLobby`): not in the record. */
  gone?(id: number): boolean;
  now(): number;
}

interface SeatTotals { row: ScoreRow | null; stats: MatchStats | null; planted: number; defused: number; playedMs: number; won: number; lost: number; assists: number; damage: number }

/** The block of a seat from its last rows and counters, by the room's own map (`room.ts` `matchSeat`'s fields). */
function blockOf(t: SeatTotals): MatchBlock {
  const s = t.stats;
  return {
    headShots: s?.headshots ?? 0, hits: s?.shotsHit ?? 0, shots: s?.shotsFired ?? 0, kills: t.row?.kills ?? 0, deaths: t.row?.deaths ?? 0,
    suicides: s?.suicides ?? 0, teamKills: s?.teamKills ?? 0, escorteesKilled: s?.escorteesKilled ?? 0, escorteesBroughtOut: s?.hostagesRescued ?? 0,
    primaryObjectives: s?.primaryObjs ?? 0, bonusObjectives: s?.bonusObjs ?? 0, bombsDefused: t.defused, bombsPlanted: t.planted, score: t.row?.score ?? 0,
  };
}

/**
 * The recorder of one room's matches. `stream` is handed to the room as an observer (its `RoomRecorder`); `open`,
 * `round` and `close` build the parts (the driver: `matchRecording`). Nothing here reaches back into the room.
 */
export class MatchRecorder {
  readonly stream: RoomRecorder;
  private opened = false;
  private id: MatchRecordId | null = null;
  private lastTick = 0;
  private roundStartTick = 0;
  private events: MatchEvent[] = [];
  private dropped = 0;
  /** WM-DATA task 4: the round's damage events (oldest first) and how many the cap dropped. */
  private damage: MatchDamage[] = [];
  private damageDropped = 0;
  private reason: string | null = null;
  private over: { round: number; winner: 'seal' | 'terrorist' | null; tick: number } | null = null;
  private rows: ScoreRow[] = [];
  private bomb: number | null = null;
  private hostages = new Map<number, number>();
  /** MS-3 review F2: the hostages rescued this round, by id -- a rescue counted once (0x11, then held, then 0x11 again). */
  private rescuedIds = new Set<number>();
  private rescued = new Map<RecordSeat, number>();
  private totals = new Map<RecordSeat, SeatTotals>();
  private readonly bots = new Set<number>();
  /** The stream told this match's first `roundStart` (the recorder is the room's observer), not yet opened. */
  private started = false;
  /** PR #753 P2: the seats this match's parts have named (the open's, then each round's `joined`), from its open. */
  private known = new Set<RecordSeat>();
  /**
   * PR #753 fold review F1: the seats first seen in a `score` since the last part, not yet named -- each as it first
   * appeared (the room's seat's name and side, else its row's), so one who joins and leaves inside a round is named too.
   */
  private pendingJoined = new Map<RecordSeat, { name: string; side: number }>();
  /**
   * PR #753 P2-a: the server's replay file open now (`replayId`: its id at its open, null at its close), and the one the
   * open match was recorded in -- latched while it is open, so a file closed before the record's close (an abandon: the
   * tee tells the replay first) is still named.
   */
  private fileNow: string | null = null;
  private matchReplay: string | null = null;
  /**
   * PR #753 P2-b: the round's roster -- the seats of the room's `score` right after its `roundStart` (`startRound`'s), less
   * its `ghosts` -- whom the room's round end counts in classic (`ghostOf`: a seat not seated at the round's start).
   */
  private roster: Set<number> | null = null;
  private rosterDue = false;
  private ghosts = new Set<number>();
  /**
   * LCM-6a: each victim's life now (by room id): the health each enemy (by room id) took from him since his last spawn or
   * the round's start -- read at his death for assists, then cleared; and the round's own assists and damage, by seat.
   * Each attacker's record seat is kept from his hit (PR #781 Codex P2): a seat that left before the death no longer
   * resolves to its account (`MatchGame.seatFor().left()`), so `seatOf` at the death would name a `seat:<n>`.
   * LATER 892: a life's entry is keyed by the attacker's room id AND that seat (`lifeKey`), so a joiner given a leaver's
   * room id starts his own entry and never takes the leaver's health over (`died`).
   */
  private lives = new Map<number, Map<string, { id: number; taken: number; seat: RecordSeat }>>();
  private roundAssists = new Map<RecordSeat, number>();
  private roundDamage = new Map<RecordSeat, number>();
  /**
   * LATER 893: assists and damage after this round's part was built (`partBuilt`: under its round screens -- a grenade
   * in flight, a burn) are `late`: at the next `roundStart` they become `carried`, and the next round's part adds them to
   * its own, so the round parts sum to the close's totals. Never the score row's round count (`assistsOf`), which reads
   * its own round only; a match's first round carries none (the last gap of the match before falls after its close).
   */
  private partBuilt = false;
  private lateAssists = new Map<RecordSeat, number>();
  private lateDamage = new Map<RecordSeat, number>();
  private carriedAssists = new Map<RecordSeat, number>();
  private carriedDamage = new Map<RecordSeat, number>();
  /**
   * LATER 1974 (OT.R186): the last death's assist decision (`died`) -- its victim, killer and credited seats -- and, by
   * seat, the room ids that seat's hits on that life were kept under, for `assistersAt`. Cleared at a round's start.
   */
  private lastDeath: { victim: number; killer: number | null; seats: RecordSeat[] } | null = null;
  private lastIds = new Map<RecordSeat, number[]>();

  /**
   * `onMatchReset`: the room's match reset (`RoomRecorder.matchReset`: the next match's start, a held game's return).
   * `onAbandoned`: the room's `abandoned` broadcast (a side emptied: `Room.abandon`), told before the abandon's `score`
   * -- whose rows `resetMatch` has zeroed -- reaches the recorder (MS-3 review F1).
   */
  constructor(private readonly room: RoomStreamSource, onMatchReset?: () => void, private readonly onAbandoned?: () => void) {
    this.stream = {
      snapshot: (tick) => { this.lastTick = tick; },
      event: (tick, ev) => { try { this.event(tick, ev); } catch { /* PT.R2's containment: never into the room's broadcast */ } },
      players: (_tick, players) => { for (const p of players) if (p.bot === true) this.bots.add(p.id); },
      matchReset: () => { onMatchReset?.(); this.forgetAssists(); },   // WM-DATA (a): after its close, as the room's rows
      replayId: (id) => { this.fileNow = id; if (id !== null && this.opened) this.matchReplay = id; },
      close: () => undefined,
    };
  }

  /** Whether a match is open (its `open` built and no `close` yet). */
  get isOpen(): boolean { return this.opened; }

  /**
   * Whether the stream told this match's start (round 1's `roundStart`) -- false when the recorder is not the room's
   * observer (another `recorder` took its place): then no record is opened, never one with empty rounds.
   */
  get streamed(): boolean { return this.started; }

  /** A seat of the room as the record names it: `cpu:<n>` for a CPU, else its account, else `seat:<n>` (none known). */
  seatOf(id: number): RecordSeat {
    if (this.bots.has(id)) return `cpu:${id}`;
    return this.room.accountOf(id) ?? `seat:${id}`;
  }

  /** The match's `open`: its identity, the game, the settings and the seats at its start. */
  open(): MatchRecordOpen {
    const m = this.room.match();
    this.id = { room: String(this.room.game), serial: m.serial, startedAt: m.startedAt };
    this.opened = true; this.started = false;
    const seats = this.room.seats();
    for (const s of seats) if (s.bot === true) this.bots.add(s.id);
    const type = this.room.gameType();
    const named = seats.map((s) => ({ seat: this.seatOf(s.id), name: s.name, side: sideNumber(s.team), joinedInProgress: false }));
    this.known = new Set(named.map((s) => s.seat));
    this.pendingJoined = new Map();
    this.matchReplay = this.fileNow;
    return {
      t: 'matchRecord', part: 'open', game: this.room.game, match: { ...this.id },
      map: this.room.map(), mode: MATCH_MODE_NAMES_ADAPTATION[type] ?? 'UNKNOWN', gameType: type,
      settings: { ...this.room.settings() }, lobbyName: this.room.lobbyName(), host: this.room.host(),
      seats: named,
      ...(this.fileNow !== null ? { replayId: this.fileNow } : {}),
      ...variantOf(this.room.variant?.() ?? null),                     // DAY-VARIANT-STATS: only when the room has one
    };
  }

  /**
   * Each seat's match counters (headshots, hits, shots, suicides, team kills, the objectives) as the room last stated
   * them: a `roundOver`'s `stats`, or -- PR #753 fourth pass -- an emptied round's report (`Room.reportEmptied`: the
   * counters in `report.seats`, no `roundOver` sent), so an abandoned close carries the round in play's.
   */
  takeStats(seats: readonly { id: number; stats: MatchStats | undefined }[]): void {
    for (const s of seats) if (s.stats) this.totalsOf(this.seatOf(s.id)).stats = { ...s.stats };
  }

  /**
   * LCM-6a: the room's `onCombatApplied` (an enemy's applied hit that took `healthTaken` health from `targetId`): the
   * attacker's damage, and his share of the victim's life for an assist. A self-hit, no health, or a seat the last
   * `score` puts on the victim's own side counts nothing (the room tells enemies only; this holds it here too).
   * WM-DATA task 4: with the hit (the observer's fourth argument), one damage event in the round's list as well -- only
   * an entry central would accept (`damageEvent`); an old three-argument caller records none.
   */
  combatApplied(attackerId: number, targetId: number, healthTaken: number, hit?: { weapon: string; part: number | null; tick: number }): void {
    if (!(healthTaken > 0) || attackerId === targetId || this.sameSide(attackerId, targetId)) return;
    let life = this.lives.get(targetId);
    if (!life) { life = new Map(); this.lives.set(targetId, life); }
    const seat = this.seatOf(attackerId);
    const key = lifeKey(attackerId, seat);                               // LATER 892: a reused room id is a new entry
    life.set(key, { id: attackerId, taken: (life.get(key)?.taken ?? 0) + healthTaken, seat });
    this.totalsOf(seat).damage += healthTaken;
    bump(this.roundDamage, seat, healthTaken);
    if (this.partBuilt) bump(this.lateDamage, seat, healthTaken);       // LATER 893: into the next round's part
    const e = hit ? damageEvent(hit, seat, this.seatOf(targetId), healthTaken) : null;
    if (e) {
      if (this.damage.length >= MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION) { this.damage.shift(); this.damageDropped++; }   // the oldest go
      this.damage.push(e);
    }
  }

  /** LCM-6a: whether the last `score` puts both seats on one side (unknown: not); asked at the hit only. */
  private sameSide(a: number, b: number): boolean {
    const ta = this.rows.find((r) => r.id === a)?.team, tb = this.rows.find((r) => r.id === b)?.team;
    return ta !== undefined && ta === tb;
  }

  /**
   * LCM-6a: a death ends `victim`'s life -- each enemy but the killer who took enough health from him gets an assist.
   * Assists everywhere (gap E): the hits are counted by record seat -- a takeover's two room ids one seat, one assist for
   * one death -- and the killer is told by his record seat too, so his kill under a new id earns him no assist beside
   * it; his hits under his kill's own room id are dropped first (the review's F1). No side check here: the room tells enemies' hits only and `combatApplied` held each at its hit, so a later
   * score putting the two on one side takes nothing away.
   */
  private died(victim: number, killer: number | null): void {
    // LATER 1974 (OT.R186): the decision taken once (`assistSeats`) -- the counts below and the room's `assistersAt` both read it.
    // The review's F3: the death before it forgotten first, so a decision that throws answers none, never that one's.
    this.lastDeath = null; this.lastIds = new Map();
    const seats = this.assistSeats(victim, killer);
    this.lastDeath = { victim, killer, seats };
    for (const seat of seats) {
      this.totalsOf(seat).assists++;
      bump(this.roundAssists, seat, 1);
      if (this.partBuilt) bump(this.lateAssists, seat, 1);              // LATER 893: into the next round's part
    }
  }

  /**
   * LCM-6a's assist decision for one death (`died`, its only caller): the record seats credited, each once -- `victim`'s
   * life ended and read here. Never asked a second time for the same death.
   */
  private assistSeats(victim: number, killer: number | null): RecordSeat[] {
    const life = this.lives.get(victim);
    this.lives.delete(victim);
    if (!life) return [];
    const killerSeat = killer === null ? null : this.seatOf(killer);
    // the review's F1: the killer's own hits are dropped by his room id, though his seat now can differ from the one his
    // hit kept (a leaver's grenade in flight: his account forgotten; a CPU hit before the stream marked it one). LATER 892:
    // all but an entry kept under ANOTHER account while the killer is himself an account -- an earlier holder of a reused
    // room id (a leaver the killer was seated after) keeps his share; a `seat:` or `cpu:` killer keeps none of his id's
    if (killer !== null) {
      for (const [k, e] of life) {
        if (e.id !== killer) continue;
        if (killerSeat !== null && isAccountSeat(killerSeat) && isAccountSeat(e.seat) && e.seat !== killerSeat) continue;
        life.delete(k);
      }
    }
    const bySeat = new Map<RecordSeat, number>();
    for (const { taken, seat } of life.values()) bump(bySeat, seat, taken);
    const credited: RecordSeat[] = [];
    for (const [seat, taken] of bySeat) {
      if (seat === killerSeat || taken < ASSIST_MIN_DAMAGE_ADAPTATION) continue;
      credited.push(seat);
    }
    this.lastIds = new Map(credited.map((seat) => [seat, [...life.values()].filter((e) => e.seat === seat).map((e) => e.id)] as const));
    return credited;
  }

  /**
   * LATER 1974 ASSIST-SCORE-PLUS-ONE (the owner's intentional divergence, R427 / R505 / MISSION OT.R186; `RoomOptions.assistersAt`):
   * the room ids of the seats `died` credited an assist at the death of `victim` by `killer` -- the same decision, read,
   * never a second rule. Only the death the stream handled last answers (the room asks right after its `kill` broadcast,
   * which reaches this recorder synchronously: `Room.broadcast` -> `opts.recorder.event` -> `event`'s `kill`); any other
   * pair answers none. Each credited seat answers at most one id: its seat's room id now (`RoomStreamSource.seats`, a
   * takeover's new id), else one of that death's own hitting ids still that seat's; a seat with neither (gone) answers
   * none, its count kept. The review's F2: a CPU's seat (`cpu:<n>`) answers its id only while the room seats a CPU there
   * (`RoomStreamSource.seats`' `bot`) -- `bots` is never cleared, so a human handed that free id later would otherwise
   * be paid the CPU's assist. Read without a side effect.
   */
  assistersAt(victim: number, killer: number): number[] {
    const d = this.lastDeath;
    if (!d || d.victim !== victim || d.killer !== killer || d.seats.length === 0) return [];
    const seated = this.room.seats();
    const out: number[] = [];
    for (const seat of d.seats) {
      if (seat.startsWith('cpu:')) {
        const id = Number(seat.slice(4));
        if (seated.some((s) => s.id === id && s.bot === true) && !out.includes(id)) out.push(id);
        continue;
      }
      const now = seated.find((s) => this.seatOf(s.id) === seat)?.id ?? (this.lastIds.get(seat) ?? []).find((id) => this.seatOf(id) === seat);
      if (now !== undefined && !out.includes(now)) out.push(now);
    }
    return out;
  }

  /**
   * WM-DATA (a) (protocol 17; a product-track READ of LCM-6a's count, never a second one): room seat `id`'s assists this
   * match and this round, by its record seat (`seatOf`: a takeover's two room ids one seat, one count) -- what the room's
   * `score` rows carry (`RoomOptions.assistsOf`). Credited at the death (`died`, at the stream's `kill`), so the `score`
   * the room broadcasts right after the kill reads it. Read without a side effect (no seat is added to the totals).
   */
  assistsOf(id: number): { match: number; round: number } {
    const seat = this.seatOf(id);
    return { match: this.totals.get(seat)?.assists ?? 0, round: this.roundAssists.get(seat) ?? 0 };
  }

  /**
   * WM-DATA (a): an abandon or a match reset zeroes the room's own rows (`Room.resetMatch`), so the assists the rows read
   * go too -- after the reset's own close has read them (`onAbandoned` / `onMatchReset`, the totals' only reader until the
   * next match's first round clears them anyway). The damage and the other counters are left as they stand.
   */
  private forgetAssists(): void {
    for (const t of this.totals.values()) t.assists = 0;
    this.roundAssists = new Map();
    this.lives = new Map();
    this.lateAssists = new Map(); this.carriedAssists = new Map();        // LATER 893: nothing carried past a reset
  }

  /** Round `n`'s part: its winner, reason and length, each seat's round rows, its events (`emptied`: a leave emptied a side). */
  round(n: number, emptied = false, decided?: 'seal' | 'terrorist' | null, respawn = false): MatchRecordRound {
    const over = this.over && this.over.round === n ? this.over : null;
    const end = over ? over.tick : this.lastTick;
    const ms = Math.max(0, Math.round(((end - this.roundStartTick) * 1000) / TICK_HZ));
    // MS-3 review F3: an emptied round has no `roundOver`; its winner is its round result's (`reportEmptied`), when handed
    const winner = over?.winner ?? decided ?? null;
    const reason = emptied ? 'emptied' : this.reason ?? (winner === null ? 'draw' : 'points');
    // PR #753 P2-b: the room's round end (`room.ts`, SEAT_ROUNDS_READING) -- each seat there at the end that played the
    // round (respawn: all; classic: the round's roster, `ghostOf`) gets its result; an emptied round none (`reportEmptied`)
    const seats = this.rows.map((r) => {
      const seat = this.seatOf(r.id);
      const t = this.totalsOf(seat);
      t.playedMs += ms;
      if (!emptied && (respawn || this.roster === null || this.roster.has(r.id)) && winner !== null) { if (r.team === winner) t.won++; else t.lost++; }
      return {
        seat, kills: r.roundKills ?? 0, deaths: r.roundDeaths ?? 0, score: r.roundScore ?? 0, rescued: this.rescued.get(seat) ?? 0, roundsWon: t.won, roundsLost: t.lost,
        ...this.roundCounts(seat),
      };
    });
    // Assists everywhere (gap C): a seat with this round's assists or damage and no row at its end (a leaver) -- once, its
    // counts zero (the room's rows, gone with it), its rounds as they stood (no result for a round it left)
    const named = new Set(seats.map((s) => s.seat));
    for (const seat of new Set([...this.roundAssists.keys(), ...this.roundDamage.keys(), ...this.carriedAssists.keys(), ...this.carriedDamage.keys()])) {
      if (named.has(seat)) continue;
      named.add(seat);
      const t = this.totalsOf(seat);
      seats.push({
        seat, kills: 0, deaths: 0, score: 0, rescued: this.rescued.get(seat) ?? 0, roundsWon: t.won, roundsLost: t.lost,
        ...this.roundCounts(seat),
      });
    }
    // PR #753 P2 (with the fold review's F1): the seats first seen in this round's `score`s (`pendingJoined`, as each first
    // appeared: a joiner gone by the round's end too), then any in the round-end rows not yet named -- each once
    this.noteJoiners(this.rows);
    const joined: NonNullable<MatchRecordRound['joined']> = [];
    for (const [seat, j] of this.pendingJoined) { this.known.add(seat); joined.push({ seat, name: j.name, side: j.side, joinedInProgress: true }); }
    this.pendingJoined = new Map();
    const part: MatchRecordRound = {
      t: 'matchRecord', part: 'round', game: this.room.game, match: { ...this.matchId() },
      round: n, winner: winner === null ? null : sideNumber(winner), reason, ms, seats, events: this.events, eventsDropped: this.dropped,
      ...(joined.length > 0 ? { joined } : {}),
      startTick: this.roundStartTick, damage: this.damage, damageDropped: this.damageDropped,   // WM-DATA task 4
    };
    fitUnderLink(part);                                                  // WM-DATA task 4: the link's byte bound
    this.events = []; this.dropped = 0; this.over = null; this.damage = []; this.damageDropped = 0;
    this.carriedAssists = new Map(); this.carriedDamage = new Map(); this.partBuilt = true;   // LATER 893
    return part;
  }

  /** A seat's assists and damage in a round's part: the round's own and LATER 893's carried from the screens before it. */
  private roundCounts(seat: RecordSeat): { assists: number; damage: number } {
    return {
      assists: (this.roundAssists.get(seat) ?? 0) + (this.carriedAssists.get(seat) ?? 0),
      damage: (this.roundDamage.get(seat) ?? 0) + (this.carriedDamage.get(seat) ?? 0),
    };
  }

  /**
   * The match's `close`: every seat's totals, CPUs included. `result`, the room's own `RoomMatchResult` when it handed
   * one over (every seat an account's): each of its seats' block and time are the room's builder's (`matchSeat`,
   * `matchSeats`: a leaver's match too); every other seat's (a CPU's, any match without a result) from the stream.
   */
  close(ended: 'complete' | 'abandoned', result?: RoomMatchResult): MatchRecordClose {
    const totals: MatchRecordClose['totals'] = [];
    const exact = new Map((result?.seats ?? []).map((s) => [String(s.account), s] as const));
    for (const [seat, t] of this.totals) {
      const r = exact.get(seat);
      totals.push(r ? { seat, block: { ...r.block }, playedMs: r.playedMs, roundsWon: r.roundsWon, roundsLost: r.roundsLost, assists: t.assists, damage: t.damage }
        : { seat, block: blockOf(t), playedMs: t.playedMs, roundsWon: t.won, roundsLost: t.lost, assists: t.assists, damage: t.damage });
      exact.delete(seat);
    }
    for (const [seat, r] of exact) totals.push({ seat, block: { ...r.block }, playedMs: r.playedMs, roundsWon: r.roundsWon, roundsLost: r.roundsLost, assists: 0, damage: 0 });
    const part: MatchRecordClose = {
      t: 'matchRecord', part: 'close', game: this.room.game, match: { ...this.matchId() }, ended, endedAt: this.room.now(), totals,
      ...(this.matchReplay !== null ? { replayId: this.matchReplay } : {}),
    };
    this.opened = false; this.matchReplay = null;
    return part;
  }

  /**
   * PR #753 F1: each seat of `rows` neither named by a part nor pending, noted as it appears now -- its name and side the
   * room's seat's (as the open's), else its row's; the room asked only when there is one, and a failure there costs the
   * names, never the stream (PT.R2).
   */
  private noteJoiners(rows: readonly ScoreRow[]): void {
    if (!this.opened) return;
    let room: ReturnType<RoomStreamSource['seats']> | null = null;
    for (const r of rows) {
      const seat = this.seatOf(r.id);
      if (this.known.has(seat) || this.pendingJoined.has(seat)) continue;
      if (room === null) { try { room = this.room.seats(); } catch { room = []; } }
      const s = room.find((x) => x.id === r.id);
      this.pendingJoined.set(seat, { name: s?.name ?? r.name, side: sideNumber(s?.team ?? r.team) });
    }
  }

  /** A seat of the room that is not in the match (`RoomStreamSource.gone`). */
  private gone(id: number): boolean { return this.room.gone?.(id) === true; }

  private matchId(): MatchRecordId {
    if (this.id) return this.id;
    const m = this.room.match();
    return { room: String(this.room.game), serial: m.serial, startedAt: m.startedAt };
  }

  private totalsOf(seat: RecordSeat): SeatTotals {
    let t = this.totals.get(seat);
    if (!t) { t = { row: null, stats: null, planted: 0, defused: 0, playedMs: 0, won: 0, lost: 0, assists: 0, damage: 0 }; this.totals.set(seat, t); }
    return t;
  }

  private push(e: MatchEvent): void {
    if (this.events.length >= MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION) { this.events.shift(); this.dropped++; }   // MS.R6: the oldest go
    this.events.push(e);
  }

  private objective(tick: number, what: Extract<MatchEvent, { kind: 'objective' }>['what'], actor: number | null): void {
    this.push({ kind: 'objective', tick, what, actor: actor === null ? null : this.seatOf(actor) });
  }

  private event(tick: number, ev: ServerEvent): void {
    this.lastTick = tick;
    switch (ev.type) {
      case 'roundStart':
        if (ev.round === 1) { this.totals = new Map(); this.id = null; this.started = true; }   // a match's first round: its counters from zero
        this.roundStartTick = tick; this.events = []; this.dropped = 0; this.reason = null; this.over = null;
        this.damage = []; this.damageDropped = 0;                        // WM-DATA task 4: the round's damage events
        this.hostages = new Map(); this.rescued = new Map(); this.rescuedIds = new Set();
        this.roster = null; this.rosterDue = true; this.ghosts = new Set(ev.ghosts ?? []);   // PR #753 P2-b: the roster at the next score
        this.lives = new Map(); this.roundAssists = new Map(); this.roundDamage = new Map();   // LCM-6a: a new life for every seat
        this.lastDeath = null; this.lastIds = new Map();                 // LATER 1974: no death of this round answered yet
        // LATER 893: the screens' late counts go into this round's part; a match's first round carries none
        this.carriedAssists = ev.round === 1 ? new Map() : this.lateAssists;
        this.carriedDamage = ev.round === 1 ? new Map() : this.lateDamage;
        this.lateAssists = new Map(); this.lateDamage = new Map(); this.partBuilt = false;
        return;
      case 'spawn': this.lives.delete(ev.id); return;                    // LCM-6a: a spawn starts a new life
      case 'kill':
        if (ev.victimKind === 'hostage') { this.objective(tick, 'hostageKilled', ev.killer); return; }
        this.died(ev.victim, ev.killer);                                 // LCM-6a: the victim's assists, before his life is gone
        this.push({
          kind: 'kill', tick, killer: ev.killer === null ? null : this.seatOf(ev.killer), victim: this.seatOf(ev.victim), weapon: ev.weapon ?? '',
          part: ev.cause === undefined ? '' : MATCH_KILL_PART_OF_CAUSE_ADAPTATION[ev.cause] ?? String(ev.cause), how: ev.how,
        });
        return;
      case 'bomb': {
        const was = this.bomb;
        this.bomb = ev.state;
        if (was === ev.state) return;                                    // a re-sent wire is no transition
        if (ev.state === BOMB_STATE.planted) { this.objective(tick, 'planted', ev.planter); if (ev.planter !== null) this.totalsOf(this.seatOf(ev.planter)).planted++; }
        else if (ev.state === BOMB_STATE.defused) { this.objective(tick, 'defused', ev.defuser); this.reason = 'defused'; if (ev.defuser !== null) this.totalsOf(this.seatOf(ev.defuser)).defused++; }
        else if (ev.state === BOMB_STATE.detonated) { this.objective(tick, 'detonated', ev.planter); this.reason = 'detonated'; }
        return;
      }
      case 'hostageState': {
        const was = this.hostages.get(ev.id);
        this.hostages.set(ev.id, ev.ai);
        if (ev.ai === 0x11 && was !== 0x11 && !this.rescuedIds.has(ev.id)) {
          this.rescuedIds.add(ev.id);
          this.objective(tick, 'rescued', ev.rescuer);
          if (ev.rescuer !== null) { const seat = this.seatOf(ev.rescuer); this.rescued.set(seat, (this.rescued.get(seat) ?? 0) + 1); }
        }
        return;
      }
      case 'escort': if (ev.kind === 'extracted') this.objective(tick, 'extracted', null); return;
      case 'eliminated': this.reason = ev.reason ?? 'elimination'; return;
      case 'timedOut': this.reason = 'timeout'; return;
      case 'timeExpired': this.reason ??= 'time'; return;
      // MS-3 review F1: the match dropped (`Room.abandon`: `resetMatch`, then this, then the zeroed `score`) -- closed now,
      // its rows as they stood, its end this moment; the zeroed rows after it belong to no open match
      case 'abandoned': this.onAbandoned?.(); this.forgetAssists(); return;   // WM-DATA (a): after its close, as the room's rows
      case 'roundOver':
        this.over = { round: ev.round, winner: ev.winner, tick };
        this.takeStats(Object.entries(ev.stats ?? {}).map(([id, stats]) => ({ id: Number(id), stats })).filter((s) => !this.gone(s.id)));
        return;
      case 'score':
        this.rows = ev.rows.filter((r) => !this.gone(r.id)).map((r) => ({ ...r }));
        if (this.rosterDue) { this.rosterDue = false; this.roster = new Set(this.rows.map((r) => r.id).filter((id) => !this.ghosts.has(id))); }
        for (const r of this.rows) { if (r.bot === true) this.bots.add(r.id); this.totalsOf(this.seatOf(r.id)).row = { ...r }; }
        this.noteJoiners(this.rows);                                     // PR #753 F1: a joiner as they first appear (its CPU mark read)
        return;
      default:
        return;
    }
  }
}

/** LATER 892: a life's entry -- the attacker's room id and the record seat his hit named (a seat is never a space). */
const lifeKey = (id: number, seat: RecordSeat): string => `${id} ${seat}`;
const bump = (m: Map<RecordSeat, number>, seat: RecordSeat, n: number): void => { m.set(seat, (m.get(seat) ?? 0) + n); };
/** LATER 892: a record seat that is an account (`seatOf`'s first choice), not a CPU's `cpu:<n>` or an unknown `seat:<n>`. */
const isAccountSeat = (seat: RecordSeat): boolean => !seat.startsWith('cpu:') && !seat.startsWith('seat:');

/** WM-DATA task 4: central's rules for a damage event (`MATCH_ROUND_DAMAGE_SHAPE_ADAPTATION`, agent/wm-data-store `round()`). */
const isCount = (x: number): boolean => Number.isSafeInteger(x) && x >= 0;
const isRecordSeat = (x: string): boolean => x.length > 0 && x.length <= 32;

/**
 * WM-DATA task 4: the damage event of one hit, or null where central would refuse it (one bad entry refuses the whole
 * part there) -- a tick or part not a count, a health not finite, a seat off 1..32 characters. A weapon past 64
 * characters is cut to 64 (central's bound, as a kill's).
 */
function damageEvent(hit: { weapon: string; part: number | null; tick: number }, attacker: RecordSeat, victim: RecordSeat, health: number): MatchDamage | null {
  const part = hit.part ?? MATCH_DAMAGE_PART_MANY_ADAPTATION;
  if (!isCount(hit.tick) || !isCount(part) || !(Number.isFinite(health) && health >= 0) || !isRecordSeat(attacker) || !isRecordSeat(victim)) return null;
  return { tick: hit.tick, attacker, victim, weapon: String(hit.weapon).slice(0, 64), part, health };
}

const utf8 = new TextEncoder();
const utf8Bytes = (s: string): number => utf8.encode(s).byteLength;

/**
 * WM-DATA task 4: a round part held under `MATCH_ROUND_PART_BYTES_MAX_ADAPTATION` -- its oldest damage events dropped
 * until it fits, each counted in `damageDropped`. Nothing else in the part is cut; a part over the bound with no damage
 * left is sent as it is.
 */
function fitUnderLink(part: MatchRecordRound): void {
  const budget = MATCH_ROUND_PART_BYTES_MAX_ADAPTATION;
  let over = utf8Bytes(JSON.stringify(part)) - budget;
  if (over <= 0 || !part.damage || part.damage.length === 0) return;
  const d = part.damage;
  let cut = 0;
  // each entry dropped from the front takes its own bytes and its comma (the last one left takes none: `[x]` -> `[]`)
  while (over > 0 && cut < d.length) { over -= utf8Bytes(JSON.stringify(d[cut])) + (cut < d.length - 1 ? 1 : 0); cut++; }
  let kept = d.slice(cut), dropped = (part.damageDropped ?? 0) + cut;
  part.damage = kept; part.damageDropped = dropped;
  // the dropped count's own digits may have grown: one more from the front until the whole part is measured under
  while (kept.length > 0 && utf8Bytes(JSON.stringify(part)) > budget) { kept = kept.slice(1); dropped++; part.damage = kept; part.damageDropped = dropped; }
}

/** The room's `RoomMatchResult` in a round's report, when it handed one over (`handOverOf`, at the match's end). */
function matchResultOf(results: readonly HandOver[] | undefined): RoomMatchResult | undefined {
  return results?.find((r): r is RoomMatchResult => r.kind === 'match');
}

/**
 * The record's driver for one room (`game.ts`): the recorder, its stream for the room, and the game's hooks -- `open` at
 * round 1's start (only when `enabled`: central's flag, MS.R4), `round` at each round's report, `close` 'complete' at the
 * match's end and 'abandoned' at a match reset with the match still open (MS.R6), or at the game's `end`. Each part goes
 * to `send`; nothing is built or sent while no match is open.
 */
export function matchRecording(source: RoomStreamSource, send: (part: MatchRecordPart) => void, enabled: () => boolean) {
  // PT.R2's containment, as `FileRecorder`'s: a failure here (a part's build, the pipe's send) never reaches the room's step
  const guard = (work: () => void): void => { try { work(); } catch { /* the record's own trouble: a gap in its rows */ } };
  const abandoned = (): void => guard(() => { if (recorder.isOpen) send(recorder.close('abandoned')); });
  const recorder: MatchRecorder = new MatchRecorder(source, abandoned, abandoned);
  let live = false;                                                     // SA-7a: a match record opened in this room
  return {
    recorder,
    stream: recorder.stream,
    onRoundStart(round: number): void {
      guard(() => {
        if (round !== 1 || !enabled() || !recorder.streamed) return;   // no stream (not the room's observer): no record
        // MS-3 review F4: an open match was closed at its reset (`matchReset`, before this round's) or its abandon
        send(recorder.open());
        live = true;                                                    // SA-7a: the record is kept or sent: the rows carry its assists
      });
    },
    onRoundOver(report: RoundOverReport): void {
      guard(() => {
        if (!recorder.isOpen || report.notBegun) return;               // LATER 3320: a round that never began is no row; the abandon closes
        if (report.emptied === true) recorder.takeStats(report.seats);  // PR #753 fourth pass: no roundOver for an emptied round
        const decided = report.results?.find((r): r is RoomRoundResult => r.kind === 'round')?.winner;
        send(recorder.round(report.round, report.emptied === true, decided, report.respawn));
        if (report.matchOver && report.emptied !== true) send(recorder.close('complete', matchResultOf(report.results)));
      });
    },
    end(): void {
      guard(() => { if (recorder.isOpen) send(recorder.close('abandoned')); });
    },
    /** LCM-6a: the room's `onCombatApplied` (`game.ts` hands it over), its failure contained as the stream's (PT.R2); WM-DATA task 4: its hit. */
    combatApplied(attackerId: number, targetId: number, healthTaken: number, hit?: { weapon: string; part: number | null; tick: number }): void {
      guard(() => recorder.combatApplied(attackerId, targetId, healthTaken, hit));
    },
    /**
     * WM-DATA (a): the room's `assistsOf` (`game.ts`, `bridge.ts` hand it over); a failure contained (PT.R2) as null: no field.
     * SA-7a (SA.R20): null -- no field on any row -- until a match record has opened in this room (`live`: `enabled()` at
     * round 1's start, central's hello flag or its own intake), so a room whose record is neither kept nor sent carries no
     * assists on either path, and the in-process bridge's replay and the match process's are byte for byte the same. Once
     * live it stays so for the room: GAME COMPLETE's rows after the complete close still read the match's count, a reset's
     * zeroes the next match's, and the column never comes and goes between two scores.
     */
    assistsOf(id: number): { match: number; round: number } | null {
      if (!live) return null;
      try { return recorder.assistsOf(id); } catch { return null; }
    },
    /**
     * LATER 1974 ASSIST-SCORE-PLUS-ONE (OT.R186): the room's `assistersAt` (`game.ts`, `bridge.ts` hand it over) -- the
     * recorder's answer for the death just handled; none until the record is live (as `assistsOf`'s null: a room whose
     * record is neither kept nor sent shows no assists and pays none), and a failure contained (PT.R2) as none.
     */
    assistersAt(victim: number, killer: number): number[] {
      if (!live) return [];
      try { return recorder.assistersAt(victim, killer); } catch { return []; }
    },
  };
}
