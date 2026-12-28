import type { StreamPlay } from './audio';
import type { DecidedWire, EscortLine, Team } from './net/protocol';
import { TICK_HZ } from './net/protocol';
import type { BombCueKind, BombStep, CueStep, HostageCueKind, RoundCues, TeamCode } from './roundCues';
import { resultLinesOf } from './resultLineMix';
import { ownerRespawnRoom } from './net/rules';
import { replayingKept } from './net/keptEvents';
import type { PerimeterCue, PerimeterStop } from './perimeterCues';

/**
 * The round's streamed audio (socomlegacy/docs/research/124 §6; an interim slice of PLAT-22): the team intro, the
 * spoken result and the win music, played as the map's own `objectives` script plays them (`./roundCues`, read off the
 * disc). Ported from Chris's browser-beta-v5 (`packages/viewer/src/roundAudio.ts`, chris/browser-beta-integration
 * d578f347): his once-a-round result, his "no cue for a draw", his bounded retry on a locked page; his MP2-only music
 * table is replaced by the map's script, and his `roundOver` trigger by the script's own two (below).
 *
 * The events, as the room sends them (`packages/match/src/room.ts`):
 * - `roundStart`: a new round -- the slot's music stops (the round is a new mission load) and the intro is scheduled
 *   from `start` (`start2` in a respawn room) by the local `player_team`;
 * - `eliminated` (classic): the branch of `start`'s loop for that winner and the local team -- the line both sides hear
 *   and the winner's music, the script's WAIT between;
 * - `timeExpired` (respawn): `mission_timer2`'s cue, the SEALs' win music whoever leads, and no line;
 * - `roundOver`: closes the round and plays nothing -- classic's time-out (`abort`) and the respawn room's result
 *   (`success2`) have no sound on the disc; the elimination's cues came the map's hold before (`eliminatedHoldS`);
 * - `reset` (a close, an abandoned round) and `setCues` (a map change): what is pending goes, the slot stops. The first
 *   cues of a map whose round has already begun (its sound data came after the room's `roundStart`) give that round its
 *   intro, on the round's own clock: a step whose moment is still to come plays at it, one whose moment has passed is
 *   not played late (`LATE_STREAM_DATA_READING`).
 *
 * - `bomb` (XR-06, research 214 s3; DEMOLITION): the bomb's cue -- `pickup`, `drop`, `planted`, `defused`, `detonated` --
 *   by the bomb's side and the local team, its streams played and its lines handed to `post` (the HUD's message window)
 *   at the script's waits. The defuse and the detonation decide the round as an elimination does; a plant in a decided
 *   round plays nothing, but in MP61's and MP62's time-out hold (LATER 150: its cue, and a defuse its own branch).
 *
 * - `hostage` (HX-5, research 239 s6; EXTRACTION): a hostage one-shot's cue -- Lead, Rescue, a kill by either side --
 *   its stream at once and its lines handed to `post` at the script's waits, whether or not the round is decided (the
 *   one-shots are sequences of their own); `decidedBy`: the branch of `start` the room's `eliminated.reason` names (the
 *   rescue win, the hostage-kill win), its waits, lines and streams, deciding the round as an elimination does.
 *
 * Once a round: the first of `eliminated` / `timeExpired` / `roundOver` / a bomb's result decides it, and the rest are
 * ignored until the next `roundStart`. The intro too sounds at most once a round: once it has played (or been let go) no `setCues` brings it
 * back. The clock is the caller's, in seconds; `frame` runs what is due.
 */

/** The players the cues go to (`./roundAudioHost` binds them to `GameAudio`): whether the play sounded, or why not. */
export interface RoundAudioOut {
  /** A stream in the one-voice music slot (SOUND flag 0x800: `FUN_00348dc0`, research 81 §6). */
  music(name: string): StreamPlay;
  /** A stream on a voice of its own (the result line, a plain 0x80 play). */
  voice(name: string): StreamPlay;
  /**
   * H48 (`./resultLineMix`; the owner's word, a recorded preference): the round-result announcement -- the winner speech,
   * the map's elimination lines (`resultLinesOf`) wherever a branch speaks them -- for its level and the slot's duck
   * (`GameAudio.playResultLine`); absent, `voice`.
   */
  resultVoice?(name: string): StreamPlay;
  stopMusic(): void;
}

/**
 * PLACEHOLDER (a browser adaptation, not the game's): a cue the page could not play -- its audio not yet unlocked by a
 * gesture (the autoplay rules) -- is tried again every `every` seconds until `within` seconds after it was due, then
 * dropped; a cue more than `within` late (cues that came after the round's start) is not played. Only the lock is
 * retried: an unknown name, the mute or an output without the slot would refuse again. The console has no lock. Chris's values (browser-beta-v5 `roundAudio.ts`: 250 ms, 5 s), kept for the
 * music too, which his dropped at once.
 */
export const UNLOCK_RETRY_PLACEHOLDER = { every: 0.25, within: 5 } as const;

/**
 * READING (the page's own case, research 124 §12): the sound data reaches the page after the room's `roundStart` (the
 * VAGSTORE reads and the decode in the worker). The console has no such case -- the mission's sound blocks are in
 * before its script runs (`FUN_00344450` at the map's load, research 124 §3) and a stream is read from the disc as it
 * plays -- so no note establishes what a late cue would do. The conservative choice: a cue whose moment (the round's
 * start plus the script's WAIT) has passed when the data comes is not played; one still to come plays at its moment; a
 * result decided before the data is not played at all. What would settle a tolerance: the console's own start latency
 * of the intro after the round's start (a PS2X audio dump or a capture of the round's start, PLAT-36).
 */
export const LATE_STREAM_DATA_READING = 'not-late' as const;

const code = (team: Team | null): TeamCode => (team === 'seal' ? 0 : team === 'terrorist' ? 8 : 16);

interface Due {
  at: number; until: number; sound: string; slot: boolean; intro: boolean;
  /** XR-06: a line to post instead of a stream (the bomb's `MESSAGE`s), and where. */
  line?: { text: string; scale: number; post: (text: string, scale: number) => void };
  /** LATER 131: an ESCORT line's step -- RescueN's and EndRescueN's kept through a decision, VIPcheck's on the time-out alone. */
  escort?: 'kept' | 'vipcheck';
}

/**
 * The room's `eliminated.reason` a map's `decided` branch answers; LATER 125: `elimination`, ESCORT's SEAL elimination;
 * LATER 130: `terroristElimination`, BREACH's Terrorist elimination.
 */
export type DecidedReason = 'rescue' | 'hostageKills' | 'elimination' | 'terroristElimination' | 'timeout';   // LATER 127 / 138: 'timeout'

/**
 * LATER 155: the page's reason for the room's word on a decided round (`DecidedWire`, a welcome's `decided`), as the page
 * maps the room's events: a rescue's, the hostage kills' and a time-out's their own; an elimination by its winner -- the
 * SEALs' `elimination` (ESCORT's branch), the Terrorists' `terroristElimination` (BREACH's), as `./netPage`'s `eliminated`
 * handler names them; the bomb's result 'other' (`decide`'s, as `bomb` decides it).
 */
export function decidedReason(d: DecidedWire): DecidedReason | 'other' {
  if (d.reason === 'rescue' || d.reason === 'hostageKills' || d.reason === 'timeout') return d.reason;
  if (d.reason === 'bomb') return 'other';
  return d.winner === 'seal' ? 'elimination' : 'terroristElimination';
}

/**
 * FORGE_ESCORT_LINES_ADAPTATION (the owner, 2026-11-06; a browser adaptation, FG.R2): ESCORT's in-round lines are read
 * off the map's own script at run time (`./roundCues` `ESCORT_IN_ROUND_LINES_READING`), by the VIP's `<name>_valve_alive`
 * -- so a Forge escort (a map with no escort script, or VIPs placed under names its script does not test) posts none and
 * staging reads as nothing happening. There, RescueN's and EndRescueN's words are posted as the reading quotes them:
 * "A VIP IS IN THE EXTRACTION ZONE" at 0.7 (MP52 @3836); "A VIP HAS BEEN EXTRACTED" at `ESCORT_EXTRACTED_SCALE_READING`.
 * No stream or music: those are each map's own. A disc escort map's VIPs keep their own lines.
 */
/**
 * ESCORT_EXTRACTED_SCALE_READING (`./roundCues` `ESCORT_IN_ROUND_LINES_READING`; research 175 §4, research 101's
 * PLAT-22 row): the scale EndRescueN's first line, "A VIP HAS BEEN EXTRACTED", is posted at -- 0.7 on every VIP (MP52
 * @4536-@4596, MP53 @4568-@4628, MP82 @4308-@4368), as the disc's `objectives` read through `roundCuesFromArchive` give it
 * (`test/golden/round-cues.json`, re-derived off the disc by `test/roundCues.parity.test.ts`). [reading, pending review]
 */
export const ESCORT_EXTRACTED_SCALE_READING = 0.7;
export const FORGE_ESCORT_LINES_ADAPTATION = {
  staged: { text: 'A VIP IS IN THE EXTRACTION ZONE', scale: 0.7 },
  extracted: { text: 'A VIP HAS BEEN EXTRACTED', scale: ESCORT_EXTRACTED_SCALE_READING },
} as const;

/**
 * ESCORT_KILL_COPY_FROM_JOIN_PLACEHOLDER (LATER 125, the review's F1): ESCORT's N-th kill one-shot of a side fires at
 * that side's count `>= N` (`mp_hostages_by_seals` / `_by_turds`: MP52 HostKill2 @2900), so each copy plays its own
 * music. The page counts the kills it is told from the round's start; a page that joined mid-round, which is not told
 * who killed the VIPs already dead (the welcome carries `alive`, not the killer's side), counts from its join and plays
 * a lower copy. And a VIP killed by a player who has since left counts nothing on the page (`netPage`'s kill handler
 * finds no side for a departed killer), where the original's valve still counts it, so that side's later kills play one
 * copy low (the narrow re-review's N2). Settled by the welcome carrying the two counts and the room telling the killer's
 * side with a hostage `kill`.
 */
export const ESCORT_KILL_COPY_FROM_JOIN_PLACEHOLDER = 'counted from the round start the page saw';

export class RoundAudio {
  /**
   * FORGE_ESCORT_LINES_ADAPTATION's switch: on only for a Forge layout that places hostages or escort zones (`./matchMount`
   * reads `forgeEscortZones`, which `./forge/playObjectives` names only then -- FP-1b, REVIEW-B 13), so any other map,
   * a disc map played unchanged included, whose script names no line for a VIP posts nothing, as the original does.
   */
  forgeEscortLines = false;
  private cues: RoundCues | null = null;
  /** H48: the map's round-result announcement lines (`resultLinesOf`), handed to `RoundAudioOut.resultVoice`. */
  private resultLines: ReadonlySet<string> = new Set();
  private queue: Due[] = [];
  private decided = false;
  /** LATER 125 (F1): each kill one-shot's count this round -- the copy it plays (`HostageCue.copies`). */
  private kills = new Map<HostageCueKind, number>();
  /**
   * LATER 125 (F2): the path that decided the round and the local side, for whether it stopped the kill one-shots
   * (`DecidedCues.stopsKills`; null: none named). LATER 159: read when a one-shot fires (`killsStopped`), as `bomb` reads
   * `timeoutPlantLive` -- a page marked decided at its welcome (`markDecided`) usually has no cues yet.
   */
  private killsBy: { path: DecidedReason; team: Team | null } | null = null;
  /** LATER 150: what decided the round -- `decidedBy`'s reason, else 'other' (an elimination, a bomb result, the round's end). */
  private reason: DecidedReason | 'other' | null = null;
  /**
   * The round in play: the local side, the room's kind, its start and whether its intro has sounded -- taken by the
   * output or let go (null: none, or closed by `reset`). The record is the round's own: cues that go and come back
   * (`setCues(null)` then cues) never give a round a second intro, whatever the page's wiring.
   */
  private round: { team: Team | null; respawn: boolean; at: number; introDone: boolean; variant: string | undefined } | null = null;
  /** LATER 2303 (`./perimeterCues`): the map's perimeter watchers by their valve, and the valves breached this round. */
  private perimeterByValve = new Map<string, PerimeterCue>();
  private breached = new Set<string>();
  /**
   * LATER 2303, the review's (1) and (4): the round decided for the watchers, and a bomb result's moment, side and local
   * team (`PerimeterCue.afterBomb`). With `breached`, kept through `reset`'s stop-all (the round's screens) until the next
   * `roundStart`: the round's closure and its valve history are the round's own.
   */
  private perimeterClosed = false;
  private perimeterResult: { kind: 'defused' | 'detonated'; owner: Team; team: Team | null; at: number; tick: number | null } | null = null;
  /**
   * Codex C85 (1): the room's simulation tick a decision is reflected in (`setPerimeterClock`; the page's: the snapshot
   * after the newest in hand), so a breach's own snapshot tick is compared with it on the room's clock, not the render's.
   */
  private perimeterClock: ((what: 'bomb' | 'decision') => number | null) | null = null;
  private perimeterDecidedTick: number | null = null;
  /**
   * Codex C85 (3), late sound data: the valves made non-zero while the map's cues were not yet in (`setPerimeter(null)`),
   * by valve, at their moment -- taken once the cues come (`setPerimeter`), as a late intro is: what is still to come
   * plays, what has passed is not played (`LATE_STREAM_DATA_READING`; the delta review's item 2).
   */
  private perimeterPending = new Map<string, { at: number; tick?: number; post?: (text: string, scale: number) => void }>();
  private perimeterKnown = false;
  /** Codex (1): when the round was decided (the deciding call's `frame`; -Infinity for a welcome into a hold), null before. */
  private perimeterDecidedAt: number | null = null;

  constructor(private readonly out: RoundAudioOut, private readonly retry: { every: number; within: number } = UNLOCK_RETRY_PLACEHOLDER) {}

  /**
   * The map's cues (null: none to play); a map change -- the slot stops, nothing pending survives. Cues where there
   * were none, in a round begun, not yet decided and whose intro has not sounded, schedule that intro from the round's
   * start (`now` given); a step whose moment has passed by `now` is let go (`LATE_STREAM_DATA_READING`).
   */
  setCues(cues: RoundCues | null, now?: number): void {
    const first = this.cues === null;
    this.cues = cues;
    this.resultLines = resultLinesOf(cues);                                 // H48
    this.queue = [];
    this.out.stopMusic();
    const r = this.round;
    if (first && cues && r && !this.decided && !r.introDone && now !== undefined) {
      this.startIntro(cues, r, now);
      this.frame(now);
    }
  }

  /**
   * A round begins: the last round's music stops and this one's intro is scheduled for the local team (null: a spectator).
   * `keptAge` (read inside a kept replay alone): the seconds since this seat's own round start, kept by the loading screen it
   * ended (`./net/keptEvents` `LAUNCH_KEPT_START_READING`); null for every other kept start, whose intro is counted heard.
   */
  roundStart(team: Team | null, respawn: boolean, now: number, variant?: string, keptAge: number | null = null): void {
    this.queue = [];
    this.decided = false; this.reason = null;
    this.kills.clear(); this.killsBy = null;
    this.breached.clear(); this.perimeterClosed = false; this.perimeterResult = null; this.perimeterDecidedAt = null; this.perimeterDecidedTick = null;   // LATER 2303: the watchers start again with the round
    this.perimeterPending.clear();
    // The second reader's (3) on C85c (JOINER_KEPT_PRESENTATION_READING): a kept round start (the round began before this
    // page came) has its intro counted heard whether or not the map's cues are in -- data that comes after the adoption
    // schedules nothing of it, as a page welcomed mid-round hears none (`setCues`'s late intro is a live round's alone).
    // ROUND1-INTRO: a launch's own kept start is no such joiner's -- it began `keptAge` ago, and its steps still to come play.
    const age = replayingKept() ? keptAge : 0;
    this.round = { team, respawn, variant, at: now - (age ?? 0), introDone: age === null };
    this.out.stopMusic();
    if (this.cues) this.startIntro(this.cues, this.round, now);
    this.frame(now);
  }

  /**
   * LATER 2303: the map's perimeter watchers (`./perimeterCues`; none: null or empty), by their valve's name spelled
   * exactly: the original matches a valve by name byte for byte (`FUN_00351ef0` D:L251006-251014 through `FUN_00198f18`,
   * research 104 R104.4), and the action an `EXECUTE_ACTION` runs by its valve's name the same way (`FUN_002b4e80`
   * D:L157219-157226) -- a spelling that differs in case is another valve, which no watcher waits on (the review's F2;
   * the disc's three breach maps spell every one alike, `perimeterCues.devdisc.test.ts`).
   */
  setPerimeter(cues: readonly PerimeterCue[] | null, now?: number): void {
    this.perimeterByValve = new Map((cues ?? []).map((c) => [c.valve, c]));
    this.perimeterKnown = cues !== null;
    if (!this.perimeterKnown) return;
    // Codex C85 (3), the delta review's item 2: the valves heard before the cues, each its watcher's from its moment (once
    // a round, as if the data had been in) -- a step whose moment has passed by `now` is let go, as `setCues` lets a late
    // intro's go (`LATE_STREAM_DATA_READING`: not played late); one still to come plays at its moment.
    const pending = [...this.perimeterPending];
    this.perimeterPending.clear();
    if (!pending.length) return;
    const before = new Set(this.queue);
    for (const [valve, p] of pending) this.perimeterAt(valve, p.at, p.post, p.tick);
    if (now === undefined) return;
    this.queue = this.queue.filter((d) => before.has(d) || d.at >= now);
    this.frame(now);
  }

  /**
   * LATER 2303 (research 174 s10.11): `valve` (a barrier's `set_accessN`) became non-zero -- its watcher's voice, music and
   * line (`post`) now, once a round (the watcher stops itself), and none once its stoppers have stopped it
   * (`perimeterStopped`). A valve no watcher waits on: nothing.
   */
  perimeter(valve: string, now: number, post?: (text: string, scale: number) => void, tick?: number): void {
    if (!this.perimeterKnown) {
      if (!this.perimeterPending.has(valve)) this.perimeterPending.set(valve, { at: now, ...(tick !== undefined ? { tick } : {}), ...(post ? { post } : {}) });
      return;
    }
    if (this.perimeterAt(valve, now, post, tick)) this.frame(now);
  }

  /**
   * Codex C85 (4): a welcome into a bomb's decided hold (after `markDecided`): the result it was -- defused or detonated, by
   * whose side -- and the room's tick it came at, where the welcome names one (a detonation's `detonateTick`; a replay's
   * fold its own tick). With a tick, the watchers' window left runs from it as in play; with none
   * (`REJOIN_DEFUSE_MOMENT_PLACEHOLDER`: a live rejoin into a defuse hold before, or without, the joiner's held score,
   * `PerimeterWatch.score`, `./perimeterWatch`), it is taken as past; called again with the tick, the window left runs from it.
   */
  perimeterHold(result: { kind: 'defused' | 'detonated'; owner: Team; team: Team | null; tick: number | null }): void {
    if (!this.perimeterClosed) return;
    this.perimeterResult = { ...result, at: -Infinity, tick: result.tick ?? -Infinity };
  }

  /** Codex C85 (1): the room's tick a decision is stamped with (null: none in hand, the render's clock then). */
  setPerimeterClock(clock: ((what: 'bomb' | 'decision') => number | null) | null): void { this.perimeterClock = clock; }

  /**
   * A watcher's steps scheduled from `at` (its valve turned non-zero then; `tick`, the room's snapshot tick that laid it),
   * once a round, none once stopped; true when.
   */
  private perimeterAt(valve: string, at: number, post?: (text: string, scale: number) => void, tick?: number): boolean {
    const c = this.perimeterByValve.get(valve);
    if (!c || this.breached.has(valve) || this.perimeterStopped(c, at, tick)) return false;
    this.breached.add(valve);
    this.schedule(c.steps, at, false, post);
    return true;
  }

  /**
   * LATER 2303, the review's F1: a welcome (a join, a rejoin after a dropped connection, a replay seek's target) -- the
   * round it names is the page's now: its breached valves forgotten and its watchers open unless this round audio holds
   * the round decided (a welcome into a decided hold closes them again through `markDecided`). The valves already non-zero
   * at the welcome stay silent: the page's valve view takes the welcome's world as its baseline (`./perimeterCues`
   * `PerimeterValves.rebaseline`). The results screen's stop-all (`reset`, no welcome) keeps the closure (the review's (4)).
   */
  perimeterWelcome(): void {
    this.breached.clear();
    this.perimeterPending.clear();                     // Codex C85b (4): a held breach is the old connection's or timeline's
    this.perimeterResult = null;
    this.perimeterClosed = this.decided;
    if (!this.decided) { this.perimeterDecidedAt = null; this.perimeterDecidedTick = null; }
  }

  /**
   * The review's (1) and Codex's (1) (research 174 s10.11, the stop timing): whether watcher `c` is stopped at `now`. Not
   * before the round is decided (a plant stops none). Each decision's stop is the script's own (`PerimeterStop`): `after`
   * seconds on, and on that tick before the watcher's turn (`start`'s, `bomb_timer`'s: stopped from that moment) or after
   * it (`breach_success`'s: a watcher still fires on that tick) -- a bomb result's by `PerimeterCue.afterBomb` (the SEAL
   * detonation 2 s, before; the defenders' defuse 3 s, after; a path that stops none, never), the time-out's and a
   * Terrorist elimination's by `afterDecision` (0, after). Every other decision -- a SEAL elimination (`start`'s, 0, before),
   * the round's end, a welcome into a decided hold -- stops it at once, and so does any decision for a cue built by hand.
   */
  private perimeterStopped(c: PerimeterCue, now: number, tick?: number): boolean {
    if (!this.perimeterClosed) return false;
    const r = this.perimeterResult;
    let stop: PerimeterStop | null | undefined;       // undefined: at once; null: this path stops none
    if (r) stop = c.afterBomb ? c.afterBomb[r.kind][r.owner][code(r.team)] ?? null : undefined;
    else if (this.reason === 'timeout') stop = c.afterDecision ? c.afterDecision.timeout[code(this.killsBy?.team ?? null)] ?? null : undefined;
    else if (this.killsBy?.path === 'terroristElimination') stop = c.afterDecision ? c.afterDecision.terroristElimination[code(this.killsBy.team)] ?? null : undefined;
    if (stop === null) return false;
    const after = stop?.after ?? 0, turn = stop?.turn ?? 'before';
    // Codex C85 (1): on the room's simulation tick when both the breach's and the decision's are in hand -- the stop's tick
    // the decision's plus its seconds, the turn by the disc's sequence order (`FUN_00270220` D:L118639-118647).
    const decided = r ? r.tick : this.perimeterDecidedTick;
    if (tick !== undefined && decided !== null) {
      const stopTick = decided + Math.round(after * TICK_HZ);
      return turn === 'after' ? tick > stopTick : tick >= stopTick;
    }
    const at = (r ? r.at : this.perimeterDecidedAt ?? now) + after;
    return turn === 'after' ? now > at : now >= at;
  }

  /** Classic: a side has no living player -- the result, as the local team's branch of the script plays it. */
  eliminated(winner: Team, team: Team | null, now: number): void {
    if (!this.decide()) return;
    if (winner === 'terrorist') this.killsBy = { path: 'terroristElimination', team };   // LATER 125 (F2)
    this.schedule(this.cues?.elimination[winner][code(team)], now);
    this.frame(now);
  }

  /** Respawn: the clock reached 00:00 -- `mission_timer2`'s cue. */
  timeExpired(now: number): void {
    if (!this.decide()) return;
    this.schedule(this.cues?.timeExpired, now);
    this.frame(now);
  }

  /**
   * XR-06 (research 214 s3): the bomb's cue `kind` for the bomb's side `owner` (the carrier's, the planting side's, the
   * defuser's) and the local team (null: a spectator), its lines to `post` as they come. A result (`defused`, `detonated`)
   * decides the round. In a round already decided (LATER 145, the bomb live through its hold): a pickup's and a drop's
   * cues play (`bomb_pickup` / `bomb_drop` are never stopped, the nine bomb maps), a plant's does not (`switch_timer`,
   * stopped by `start`'s every elimination branch on all nine, and by MP73's `breach_success`). LATER 150: in a round the
   * BREACH time-out decided where its path leaves `switch_timer` running (`DecidedCues.timeoutPlantLive`: MP61, MP62) a
   * plant plays its cue, and a defuse the `defuse` branch's own steps, the round already decided.
   */
  bomb(kind: BombCueKind, owner: Team, team: Team | null, now: number, post?: (text: string, scale: number) => void): void {
    const live = this.decided && this.reason === 'timeout' ? this.cues?.decided?.timeoutPlantLive : undefined;   // LATER 150
    if (live && kind === 'defused') {
      this.schedule(live.defused[owner][code(team)], now, false, post);
      this.frame(now);
      return;
    }
    if (kind === 'defused' || kind === 'detonated') {
      if (!this.decide()) return;
      const tick = this.perimeterClock?.('bomb') ?? null;   // Codex C85b: -Infinity for a result before the page joined, with no tick of its own
      this.perimeterResult = { kind, owner, team, at: tick === -Infinity ? -Infinity : now, tick };
    } else if (this.decided && kind === 'planted' && !live) return;
    this.schedule(this.cues?.bomb?.[kind][owner][code(team)], now, false, post);
    this.frame(now);
  }

  /**
   * HX-5 (research 239 s6): a hostage one-shot's cue (`RoundCues.hostages`), its stream now and its lines to `post` at the
   * script's waits; played in a decided round too (the one-shots run beside `start`).
   */
  hostage(kind: HostageCueKind, now: number, post?: (text: string, scale: number) => void): void {
    const c = this.cues?.hostages?.[kind];
    if (!c) return;
    // LATER 125: a cue with copies (ESCORT's kill one-shots) plays the copy its count this round names (F1), and none
    // once the deciding path stopped them (F2); EXTRACTION's play `sound` then `lines` in any round, as before.
    let steps: BombStep[], stays: Due['escort'];
    if (c.copies && c.copies.length > 0) {
      if (this.decided && this.killsStopped()) return;
      const n = (this.kills.get(kind) ?? 0) + 1;
      this.kills.set(kind, n);
      steps = [...c.copies[Math.min(n, c.copies.length) - 1]!];
    } else {
      stays = 'kept';   // the script's one-shots run beside `start`: their second line outlasts the decision
      steps = c.sound ? [{ sound: c.sound, slot: false }] : [];
      for (const l of c.lines) steps.push({ wait: l.waitBefore }, { message: l.text, locId: l.locId, scale: l.scale });
    }
    this.schedule(steps, now, false, post, stays);
    this.frame(now);
  }

  /**
   * HX-5: the round decided by the room's `eliminated.reason` -- `start`'s rescue-win or hostage-kill branch for the local
   * team (`RoundCues.decided`), its lines to `post`. Whether the map's cues hold that branch (false: the page posts the
   * elimination's lines instead).
   */
  decidedBy(reason: DecidedReason, team: Team | null, now: number, post?: (text: string, scale: number) => void): boolean {
    const steps = this.cues?.decided?.[reason]?.[code(team)];   // LATER 125: `elimination` is ESCORT's alone
    if (!steps) return false;
    if (!this.decide(reason)) return true;
    this.reason = reason;                                                                    // LATER 150
    this.killsBy = { path: reason, team };                                                // LATER 125 (F2)
    this.schedule(steps, now, false, post);
    this.frame(now);
    return true;
  }

  /**
   * LATER 155: a page that joins or reconnects in a decided hold (the welcome's `decided`, through `decidedReason`): the
   * round marked decided by `reason`, nothing scheduled -- its lines and music sounded before this page was there (a
   * joiner's welcome plays none) -- so the hold's rules follow as on a page that saw the decision: a plant's and a defuse's
   * (`bomb`: after MP61's and MP62's time-out the plant's cue and the defuse branch's own steps, else nothing; never a
   * second result) and the kill one-shots' (`killsStopped`, read when one fires: LATER 159). Already decided: nothing.
   */
  markDecided(reason: DecidedReason | 'other', team: Team | null): void {
    if (!this.decide(reason)) return;
    this.reason = reason;
    this.killsBy = reason !== 'other' ? { path: reason, team } : null;
    this.perimeterDecidedAt = -Infinity; this.perimeterDecidedTick = -Infinity;   // LATER 2303: decided before the welcome
  }

  /**
   * LATER 131 (`ESCORT_IN_ROUND_LINES_READING`): the room's `escort` -- RescueN's or EndRescueN's steps for the VIP it names,
   * or VIPcheck's for the local team, its lines to `post`; in any round, decided or not (the room tells VIPcheck's only
   * while it runs). A VIP or a team the cues lack: nothing.
   */
  escort(kind: EscortLine, vip: string | null, team: Team | null, now: number, post?: (text: string, scale: number) => void): void {
    const e = this.cues?.escort;
    const by = !e || kind === 'aborted' ? null : kind === 'staged' ? e.staged : e.extracted;
    const steps = kind === 'aborted' ? e?.aborted[code(team)] : by && vip !== null && Object.prototype.hasOwnProperty.call(by, vip) ? by[vip] : undefined;
    if (!steps) {
      // A Forge escort (no script of its own, or VIPs it does not name): the script's words posted (FORGE_ESCORT_LINES_ADAPTATION).
      if (this.forgeEscortLines && kind !== 'aborted' && post) post(FORGE_ESCORT_LINES_ADAPTATION[kind].text, FORGE_ESCORT_LINES_ADAPTATION[kind].scale);
      return;
    }
    this.schedule(steps, now, false, post, kind === 'aborted' ? 'vipcheck' : 'kept');
    this.frame(now);
  }

  /** The round's result screens: the round is over; nothing of its own plays (`abort`, `success2`). */
  roundOver(now: number): void {
    if (this.decide()) this.queue = [];
    this.frame(now);
  }

  /** A close, an abandoned round: nothing pending, the slot stopped. */
  reset(): void {
    this.queue = [];
    this.decided = false; this.reason = null;
    this.kills.clear(); this.killsBy = null;
    // LATER 2303, the review's (4): the watchers' closure and the valves breached stay the round's (to `roundStart`, or a
    // welcome's `perimeterWelcome`: a rejoin or a seek names its own round). Codex C85b (4): a breach held for late sound
    // data does not -- after a reset (a dropped connection, a seek) it would spend the next round's watcher or replay an
    // old timeline's line.
    this.perimeterPending.clear();
    this.round = null;
    this.out.stopMusic();
  }

  /** Runs what is due, in order; a play the lock refused is tried again (`UNLOCK_RETRY_PLACEHOLDER`), a stale one dropped. */
  frame(now: number): void {
    if (this.perimeterClosed && this.perimeterDecidedAt === null) this.perimeterDecidedAt = now;   // LATER 2303: the decision's moment
    const keep: Due[] = [];
    for (const d of this.queue) {
      if (d.at > now) { keep.push(d); continue; }
      if (now > d.until) { this.introOver(d); continue; }
      if (d.line) { d.line.post(d.line.text, d.line.scale); continue; }
      const got = d.slot ? this.out.music(d.sound) : this.resultLines.has(d.sound) && this.out.resultVoice ? this.out.resultVoice(d.sound) : this.out.voice(d.sound);   // H48
      if (got === 'locked' && now + this.retry.every <= d.until) keep.push({ ...d, at: now + this.retry.every });
      else this.introOver(d);
    }
    this.queue = keep;
  }

  /** `start`'s cue for the local team, `start2`'s in a respawn room (the classic one where a map has no start2). */
  private intro(c: RoundCues, team: Team | null, respawn: boolean, variant?: string): readonly CueStep[] | undefined {
    // Never fall back to the classic VIP, hostage or bomb briefing in a Suppression adaptation.
    if (respawn && !c.introRespawn && ownerRespawnRoom(c.map, 'respawn', variant)) return undefined;
    return (respawn ? c.introRespawn ?? c.intro : c.intro)[code(team)];
  }

  /**
   * LATER 125 (F2) / LATER 159: whether the path that decided the round stopped the kill one-shots, on the cues as they are
   * now (`killsBy`): the map's `stopsKills` for that path and side.
   */
  private killsStopped(): boolean {
    const by = this.killsBy;
    return by !== null && this.cues?.decided?.stopsKills?.[by.path]?.[code(by.team)] === true;
  }

  /**
   * The first decision of a round clears what is pending (an intro not yet heard) and is the only one. LATER 131: ESCORT's
   * RescueN and EndRescueN run beside `start` (no branch stops them), and VIPcheck past the time-out alone (neither
   * `mission_timer` nor `escort_success` stops it; every branch of `start` does): their pending steps stay.
   */
  private decide(reason: DecidedReason | 'other' = 'other'): boolean {
    if (this.decided) return false;
    this.decided = true; this.reason = 'other';
    this.perimeterClosed = true; this.perimeterDecidedAt = null; this.perimeterDecidedTick = this.perimeterClock?.('decision') ?? null;   // LATER 2303: kept through `reset`; its moment at `frame`, its tick now
    if (this.perimeterDecidedTick === -Infinity) this.perimeterDecidedAt = -Infinity;   // Codex C85b: decided before the page joined
    this.queue = this.queue.filter((d) => d.escort === 'kept' || (d.escort === 'vipcheck' && reason === 'timeout'));
    return true;
  }

  /** An intro step taken by the output, refused for good or let go: the round's intro is over (it is not scheduled again). */
  private introOver(d: Due): void {
    if (d.intro && this.round) this.round.introDone = true;
  }

  /** Round `r`'s intro scheduled from its own start; a step whose moment has passed by `now` is let go (`LATE_STREAM_DATA_READING`). */
  private startIntro(cues: RoundCues, r: { team: Team | null; respawn: boolean; at: number; variant: string | undefined }, now: number): void {
    this.schedule(this.intro(cues, r.team, r.respawn, r.variant), r.at, true);
    this.queue = this.queue.filter((d) => { if (d.at >= now) return true; this.introOver(d); return false; });
  }

  private schedule(steps: readonly BombStep[] | undefined, now: number, intro = false, post?: (text: string, scale: number) => void, escort?: Due['escort']): void {
    // JOINER_KEPT_PRESENTATION_READING (`./net/keptEvents`; R2749, the adoption is the welcome): a kept event's cue is
    // scheduled never -- its decision, round and closure are folded by the caller as they are, its steps not (an intro
    // counted heard, so late sound data does not bring it back: a page welcomed mid-round hears none) -- but the intro of
    // a launch's own start, which `roundStart` left open (`LAUNCH_KEPT_START_READING`).
    if (replayingKept() && !(intro && this.round && !this.round.introDone)) return;
    let t = now;
    const kept = escort ? { escort } : {};                                          // LATER 131
    for (const s of steps ?? []) {
      if ('wait' in s) t += s.wait;
      else if ('message' in s) {
        // A line its map's strings did not fill, or no window to post it to: nothing.
        if (s.message !== null && post) this.queue.push({ at: t, until: t + this.retry.within, sound: '', slot: false, intro, line: { text: s.message, scale: s.scale, post }, ...kept });
      } else this.queue.push({ at: t, until: t + this.retry.within, sound: s.sound, slot: s.slot, intro, ...kept });
    }
  }
}
