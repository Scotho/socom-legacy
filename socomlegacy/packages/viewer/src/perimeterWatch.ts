import { SNAPSHOT_HZ, TICK_HZ, type Team } from './net/protocol';
import { PerimeterValves, type PerimeterWorld } from './perimeterCues';
import type { RoundAudioHost } from './roundAudioHost';
import type { WorldState } from './worldState';

/**
 * LATER 2303 (`./perimeterCues`, research 174 s10.11), the review's (3): the map's PERIMETER BREACHED watchers follow
 * their valves (a barrier's `set_accessN`) as the room's world, laid on the page's by the client's accepted snapshots,
 * holds them (`PerimeterValves`, `PERIMETER_VALVE_NODES_READING`) -- whatever set one: a barrier's death or MP61's
 * Whiskey strike -- polled once a frame (`frame`). A welcome takes the world as it stands then, silently
 * (`PERIMETER_JOINER_PLACEHOLDER`); the round audio plays a watcher once a round, none once its stoppers stopped it.
 *
 * LITE-BREACH (LATER 2790, research 174 s10.14): `./netPage`'s perimeter watcher MOVED UNCHANGED into one helper both
 * pages mount -- the full page's `NetPage` and the Xbox Lite page (`./xboxPrototype/walkingRuntime`) -- each feeding it the
 * same events: the welcome (`welcome`, and a decided bomb hold's `hold`), the round's start (`roundStart`), the score
 * (`score`), the bomb (`adoptBomb`), a lobby adoption's replay (`adoptStart`, `adoptEnd`), every event's start (`heard`),
 * the world's changes (`bind`'s hook) and the frame (`frame`). Its page's reads are its deps (`PerimeterWatchDeps`).
 */
export class PerimeterWatch {
  private readonly valves = new PerimeterValves();
  /** HX-5: the message window's post, as the round's audio hands a script line to it (`RoundAudio`'s `post`). */
  private readonly post = (text: string, scale: number): void => { this.d.post(text, scale); };

  constructor(private readonly d: PerimeterWatchDeps) {}

  /**
   * Codex C85 (4): a welcome into a bomb's decided hold hands the round audio the result -- state 5 detonated by the
   * planting side, state 4 defused by the other (the room's own rule, `bomb.ts` `result`) -- and its tick where the
   * welcome names one: a detonation's is its `detonateTick`; a replay's fold names its own (`decidedTick`); a live
   * rejoin into a defuse awaits the joiner's held score (`score`, C85b (6); without it
   * `REJOIN_DEFUSE_MOMENT_PLACEHOLDER`).
   */
  hold(ev: { objective?: { state: number; plantingTeam: Team | null; detonateTick: number | null } }): void {
    const o = ev.objective;
    if (!o?.plantingTeam || (o.state !== 4 && o.state !== 5)) return;
    const detonated = o.state === 5, folded = (ev as { decidedTick?: number }).decidedTick;
    const at = typeof folded === 'number' ? folded : detonated ? o.detonateTick : null;
    const tick = at === null ? null : this.tick('event', at);
    const owner: Team = detonated ? o.plantingTeam : o.plantingTeam === 'seal' ? 'terrorist' : 'seal';
    this.d.roundAudio()?.perimeterHold?.({ kind: detonated ? 'detonated' : 'defused', owner, team: this.d.localTeam(), tick });
    if (!detonated && at === null && o.detonateTick !== null) this.defuse = { detonateTick: o.detonateTick, owner };   // C85b (6)
  }
  /**
   * Codex C85 (1): the world's `changed` hook notes each change in the client's snapshot with that snapshot's tick, and
   * the round audio stamps a decision with the snapshot after the newest in hand (the room broadcasts a tick's events
   * before its snapshot, `Room.stepRoom`; one every `TICK_HZ / SNAPSHOT_HZ` ticks) -- the stop compared on the room's tick.
   */
  private hooked: { world: object; off: () => void } | null = null;
  /**
   * Codex C85 (1), (4) (the delta review's F1): the room tick a perimeter change ('change') or a decision ('event') is
   * dated by -- the first snapshot that reflects it (`PERIMETER_TICK_QUANTUM_READING`). A replay names it off its
   * recording (`ReplayClient.perimeterTick`, `at` its tick or the record being told); a live client off its newest
   * snapshot (`heardTick`): a change is the snapshot just taken, an event the one after it; a live `at` as it is.
   */
  private tick(kind: 'change' | 'event', at?: number): number | null {
    const client = this.d.client();
    const replay = (client as { perimeterTick?(at?: number): number | null }).perimeterTick;
    if (typeof replay === 'function') return replay.call(client, at);
    if (at !== undefined) return at;
    const t = client.heardTick?.() ?? null;
    if (kind === 'change') return t;
    // The second reader's (1) on C85c (C85b (5) not closed): an event heard while no snapshot has come since the welcome
    // is reflected in the first snapshot after the welcome's tick -- the room sends a welcome between its steps, at its
    // `tick`, after that step's snapshot (`Room.stepRoom` ends on `snapshots()` every `TICK_HZ / SNAPSHOT_HZ` ticks), so a
    // joiner's first snapshot is the first such tick past it. Was: null, and the watcher then compared render times, which
    // stopped a breach that same snapshot carried once the frame came after the decision. A snapshot held from before the
    // welcome (one connection's re-welcome) is older than it: the later of the two names the event.
    const step = Math.round(TICK_HZ / SNAPSHOT_HZ), w = this.welcomeTick;
    const afterSnap = t === null ? null : t + step, afterWelcome = w === null ? null : (Math.floor(w / step) + 1) * step;
    if (afterSnap === null || afterWelcome === null) return afterSnap ?? afterWelcome;
    return Math.max(afterSnap, afterWelcome);
  }
  /** The second reader's (1): the room tick of the welcome this page last took (its `tick`), or null before one. */
  private welcomeTick: number | null = null;
  /**
   * Codex C85b (5): the tick capture installed where the client is bound -- the page's construction, then each event --
   * not at its first rendered frame, so a decision and a breach heard before that frame carry their ticks. The round
   * audio's perimeter clock is this page's from its construction (a reopened test room's page takes it over at once).
   */
  private bound = false;
  /** The page's world hook let go (`close`, `release`): a page reopened on the same world binds its own (the test room). */
  unhook(): void { this.hooked?.off(); this.hooked = null; }
  bind(): void {
    if (!this.bound) { this.bound = true; this.d.roundAudio()?.setPerimeterClock?.((what) => this.decisionTick(what)); }
    const world = this.d.world();
    if (world && this.hooked?.world !== world) {
      this.hooked?.off();
      const off = (world as { on?: WorldState['on'] }).on?.({ changed: () => { this.valves.note(world, this.tick('change')); } });
      this.hooked = { world, off: off ?? (() => undefined) };
    }
  }
  /**
   * Codex C85b (6): a welcome into a defenders' defuse hold names the fuse's end (`objective.detonateTick`, kept through
   * state 4, `bomb.ts` `defuse`) but not the defuse's tick; the room's joiner score after it holds the clock at the
   * defuse's remainder (`clockHeld`: `Room.holdClock` takes `timeLeft()` in the defuse's own step, and while planted the
   * round's end is the detonate tick, `Room.plantedClock`; only EXTRACTION's penalty minute moves it, and no BREACH map
   * has one), so the defuse's tick is `detonateTick - timeLeft x TICK_HZ`. Awaited here until that score comes; with
   * either datum missing the hold stays past (`REJOIN_DEFUSE_MOMENT_PLACEHOLDER`).
   */
  private defuse: { detonateTick: number; owner: Team } | null = null;
  /**
   * Codex C85b, the hub reviewer's third delta (B), and the coordinator's ruling (a choice between readings, logged for
   * the owner; research 174 s10.11): A LOBBY ADOPTION IS THE JOIN. The front end's match page takes over its lobby's
   * client (`./matchMount` `join`), which heard the room through the page's whole map load; for a late joiner that is the
   * round in play. What stood when the page took it over is the joiner's (`PERIMETER_JOINER_PLACEHOLDER`: silent): the
   * valve view's baseline is the world as adopted. A decision the kept events replay -- here, then the bomb's view's
   * (`acts.roomEvents.emit`), all before any live event or frame -- is dated by its own tick where the wire gives one (a
   * detonation's `detonateTick`; a defuse's from the held score, `score`), else as before the adoption
   * (-Infinity: its watchers' window judged from when it happened, which was before the page came up). Open from the
   * adoption to the first live event or frame; null on every other page.
   */
  private adopt: { bombTick: number | null } | null = null;
  /** The tick the round audio stamps a decision ('decision') or a bomb's result ('bomb') with (`RoundAudio.setPerimeterClock`). */
  private decisionTick(what: 'bomb' | 'decision'): number | null {
    const a = this.adopt;
    if (a) return what === 'bomb' && a.bombTick !== null ? a.bombTick : -Infinity;
    return this.tick('event');
  }
  /** Codex C85b: a kept bomb result in the adoption's replay -- a detonation by its `detonateTick`, a defuse awaiting the held score. */
  adoptBomb(ev: { state: number; plantingTeam: Team | null; detonateTick: number | null }): void {
    const a = this.adopt;
    if (!a || !this.d.adopting() || !ev.plantingTeam || (ev.state !== 4 && ev.state !== 5)) return;
    if (ev.state === 5) { a.bombTick = ev.detonateTick === null ? null : this.tick('event', ev.detonateTick); return; }
    a.bombTick = null;
    if (ev.detonateTick !== null) this.defuse = { detonateTick: ev.detonateTick, owner: ev.plantingTeam === 'seal' ? 'terrorist' : 'seal' };
  }
  score(ev: { timeLeft: number | null; clockHeld?: true }): void {
    const d = this.defuse;
    if (!d || ev.timeLeft === null || ev.clockHeld !== true) return;
    this.defuse = null;
    const tick = this.tick('event', d.detonateTick - Math.round(ev.timeLeft * TICK_HZ));
    if (this.adopt) this.adopt.bombTick = tick;              // C85b: the kept defuse's own tick, for the bomb's view
    this.d.roundAudio()?.perimeterHold?.({ kind: 'defused', owner: d.owner, team: this.d.localTeam(), tick });
  }
  frame(): void {
    this.adopt = null;                                               // Codex C85b: the adoption's replay is over
    this.bind();
    const world = this.d.world();
    // OT.R282: polled all the same, so nothing of an owner's respawn room is told later; asked here, off the room's rules, as a
    // page welcomed into a round in play hears no `roundStart`
    const silent = this.d.missionSilent?.() === true;
    for (const { valve, tick } of this.valves.pollTicked(world)) if (!silent) this.d.roundAudio()?.perimeter?.(valve, this.post, tick ?? undefined);
  }

  // ---- the page's call sites, one line each (`./netPage`'s, MOVED UNCHANGED) ----

  /** Every event's start: a live event ends the adoption's replay (Codex C85b), and the tick capture is installed (C85b (5)). */
  heard(): void {
    if (!this.d.adopting()) this.adopt = null;                       // Codex C85b: a live event ends the adoption's replay
    this.bind();                                                     // Codex C85b (5): before the first frame too
  }
  /** A welcome: the old hold's defuse dropped, its tick kept, its world the baseline, the watchers open for its round. */
  welcome(ev: { tick?: unknown; env?: { states: readonly { id: number; active: boolean }[] } }): void {
    this.defuse = null;                                              // Codex C85b (6): the old hold's
    this.welcomeTick = typeof ev.tick === 'number' ? ev.tick : null;   // the second reader's (1): `tick`
    this.valves.rebaseline(this.d.world(), ev.env);                  // LATER 2303 (Codex 3, C85): the welcome's world
    this.d.roundAudio()?.perimeterWelcome?.();                       // LATER 2303 (review F1): the watchers open for its round
  }
  /** A round's start: every action valve at 0 again (Codex C85). */
  roundStart(): void { this.valves.roundStart(); }
  /** A lobby adoption's replay begins (Codex C85b): the adoption is the join. */
  adoptStart(): void { this.adopt = { bombTick: null }; }
  /** A lobby adoption's replay ended (C85b): the world as adopted, silent -- even past a throw (L3). */
  adoptEnd(): void { this.valves.rebaseline(this.d.world()); }
}

/** What the watcher reads of its page (`./netPage` `NetPage`'s own reads before the move). */
export interface PerimeterWatchDeps {
  /** The page's client now (a reconnect replaces it): its newest snapshot's tick (`heardTick`); a replay's own `perimeterTick`. */
  client(): { heardTick?(): number | null };
  /** The page's world (the room's state off the wire), or null when none. */
  world(): (PerimeterWorld & object) | null;
  /** The round audio's watcher half (`./roundAudioHost`); absent, silent. */
  roundAudio(): {
    perimeter?: RoundAudioHost['perimeter']; perimeterWelcome?: RoundAudioHost['perimeterWelcome'];
    setPerimeterClock?: RoundAudioHost['setPerimeterClock']; perimeterHold?: RoundAudioHost['perimeterHold'];
  } | undefined;
  /** The message window's post (the watcher's PERIMETER BREACHED line). */
  post(text: string, scale: number): void;
  /** The local seat's side for the round's cues: a player's team, null for a spectator. */
  localTeam(): Team | null;
  /** True while the page replays a lobby adoption's kept events. */
  adopting(): boolean;
  /** OT.R282 (an adaptation): the room plays the owner's respawn on a map with a mission (`./net/rules` `ownerRespawnRoom`); absent, no. */
  missionSilent?(): boolean;
}
