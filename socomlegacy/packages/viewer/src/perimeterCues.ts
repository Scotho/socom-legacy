import { decodeEffectProgram, type EffectCondition, type EffectOp, type EffectProgram, type ZAnimArchive } from '@s2u/scene';
import { bombStep, evaluateCondition, type BombStep, type CuesByTeam, type TeamCode } from './roundCues';
import type { MapMeta } from './mapMeta';
import { placeRefs, type SceneProgram } from './sceneHealth';

/**
 * LATER 2303 (LANE SUJO-FINISH item (c); research 174 section 10.11; a reading off the disc, pending review): the
 * breach maps' 'PERIMETER BREACHED' watchers, read off each map's `objectives` (MZANIM.ZAR, `decodeEffectProgram`). The
 * shape, as the disc has it on MP61 (`music1`..`music6`), MP62 and MP73 (`music1`..`music3`) and on no other map: a
 * sequence started with the animation (activation 1) whose first ops are a WHILE on one valve equal to 0 (operation 2,
 * operand 0: the loop holds while the valve is 0) and its END_WHILE, then only sounds and messages, then a
 * STOP_SEQUENCE of itself. Its valve is a barrier's `set_accessN` (the action the barrier's death executes, research 174
 * s3), so once that barrier falls the voice (`^PH_0031`..`^PH_0033`), the music cue (`MUS_MP_BREACH_1`..`3`) and the line
 * PERIMETER BREACHED (scale 0.7) play once, on every console. `start`, `bomb_timer` and `breach_success` stop the
 * watchers (`stoppedBy`) -- each only inside a branch that decides the round, never at a plant -- but not always at the
 * decision: the review's (1) (research 174 s10.11, the stop timing) -- the SEAL detonation's branch of `bomb_timer` stops
 * them after its WAIT 2, and the defender's defuse branch of `defuse` WAITs 3 before the `mp_winner = 8` that releases
 * `breach_success` (`afterBomb`); every other decision stops them at once (`RoundAudio.perimeter`). A step is the round
 * cues' own (`./roundCues` `bombStep`: a sound in the music slot by its flags 0x800 / 0x400, else a voice).
 */
export interface PerimeterCue {
  /** The watcher's sequence (`music1`). */
  sequence: string;
  /** The valve it waits on (`set_access1`): non-zero, it plays. */
  valve: string;
  /** What it plays, in order: the voice, the music, the line. */
  steps: BombStep[];
  /** The other sequences of the program that stop it (`STOP_SEQUENCE`), sorted. */
  stoppedBy: string[];
  /**
   * The review's (1): the seconds from a bomb result (the room's `bomb` event: `defused`, `detonated`), by the side in
   * it (`bomb_owner`) and the local team, to this watcher's stop by its stoppers as the script runs them (`stopAfter`);
   * a team absent: that path never stops it. Every other decision (an elimination, the time-out, the round's end) stops
   * it at once. Absent on a cue built by hand: then it stops at any decision.
   */
  afterBomb?: PerimeterAfterBomb;
  /**
   * Codex (1): the other decisions' stops, by the local team -- `start`'s SEAL elimination, its Terrorist elimination
   * (`mp_winner = 8`, `breach_success`) and `mission_timer`'s time-out -- as the stoppers run (`stopOf`). Absent on a cue
   * built by hand: then a decision stops it at once.
   */
  afterDecision?: PerimeterAfterDecision;
}

/**
 * A stop as the script runs it: `after` seconds from the decision, on that tick `before` the watcher's turn (the stopper
 * steps earlier in the program's file order: `start`, `bomb_timer`) or `after` it (`breach_success`), each tick stepping
 * the sequences in order (`FUN_00270220` D:L118639-118647) and a STOP_SEQUENCE acting when executed (`FUN_0025d230`).
 */
export interface PerimeterStop { after: number; turn: 'before' | 'after' }
/** `PerimeterCue.afterBomb`: by result, by the side in it, by the local team (`player_team`). */
export type PerimeterAfterBomb = Record<'defused' | 'detonated', Record<'seal' | 'terrorist', CuesByTeam<PerimeterStop>>>;
/** `PerimeterCue.afterDecision`: by decision, by the local team. */
export type PerimeterAfterDecision = Record<'sealElimination' | 'terroristElimination' | 'timeout', CuesByTeam<PerimeterStop>>;

/** The watcher a sequence's ops are, or null (the shape above). */
function watcherOf(name: string, ops: readonly EffectOp[]): { valve: string; steps: BombStep[] } | null {
  const loop = ops[0];
  const conditions = loop?.op === 'while' && !loop.forever ? loop.conditions ?? [] : [];
  if (conditions.length !== 1 || ops[1]?.op !== 'endWhile') return null;
  const c = conditions[0]!;
  if (c.kind !== 'valve' || c.operation !== 2 || c.operand !== 0) return null;
  const steps: BombStep[] = [];
  for (let i = 2; i < ops.length; i++) {
    const o = ops[i]!;
    if (o.op === 'stopSequence' && o.sequence === name && i === ops.length - 1) break;
    if (o.op !== 'sound' && o.op !== 'message') return null;
    const s = bombStep(o);
    if (!s) return null;
    steps.push(s);
  }
  return steps.length ? { valve: c.valve, steps } : null;
}

/** The program's perimeter watchers, in its sequences' order. */
export function perimeterCues(program: EffectProgram): PerimeterCue[] {
  const out: PerimeterCue[] = [];
  for (const s of program.sequences) {
    if (s.activation !== 1) continue;
    const w = watcherOf(s.name, s.ops);
    if (!w) continue;
    const stoppedBy = program.sequences
      .filter((q) => q.name !== s.name && q.ops.some((o) => o.op === 'stopSequence' && o.sequence === s.name))
      .map((q) => q.name).sort();
    out.push({ sequence: s.name, valve: w.valve, steps: w.steps, stoppedBy, afterBomb: afterBomb(program, s.name), afterDecision: afterDecision(program, s.name) });
  }
  return out;
}

/** The bomb's results the round audio takes (`RoundAudio.bomb`): the sequence that plays each and the `mp_bomb` it waits on. */
const RESULTS = { defused: { sequence: 'defuse', state: 4 }, detonated: { sequence: 'bomb_timer', state: 5 } } as const;
/** `bomb_owner`: 1 the SEALs, 2 the Terrorists (`./roundCues` `BOMB_OWNER`). */
const OWNER = { seal: 1, terrorist: 2 } as const;
const TEAM_CODES: readonly TeamCode[] = [0, 8, 16];

function afterBomb(program: EffectProgram, watcher: string): PerimeterAfterBomb {
  const by = (kind: keyof typeof RESULTS) => Object.fromEntries((['seal', 'terrorist'] as const).map((side) => {
    const teams: CuesByTeam<PerimeterStop> = {};
    for (const team of TEAM_CODES) {
      const valves = { mp_bomb: RESULTS[kind].state, bomb_owner: OWNER[side], player_team: team, mission_complete: 0, mission_failure: 0 };
      const d = stopOf(program, RESULTS[kind].sequence, valves, watcher);
      if (d !== null) teams[team] = d;
    }
    return [side, teams];
  })) as Record<'seal' | 'terrorist', CuesByTeam<PerimeterStop>>;
  return { defused: by('defused'), detonated: by('detonated') };
}

/** Codex (1): `start`'s eliminations (`aiteam_08` / `aiteam_00` 0: that side has no one left) and `mission_timer`'s time-out. */
function afterDecision(program: EffectProgram, watcher: string): PerimeterAfterDecision {
  const by = (sequence: string, valves: Record<string, number>): CuesByTeam<PerimeterStop> => {
    const teams: CuesByTeam<PerimeterStop> = {};
    for (const team of TEAM_CODES) {
      const d = stopOf(program, sequence, { ...valves, player_team: team, mission_complete: 0, mission_failure: 0 }, watcher);
      if (d !== null) teams[team] = d;
    }
    return teams;
  };
  return {
    sealElimination: by('start', { aiteam_08: 0, aiteam_00: 1 }),
    terroristElimination: by('start', { aiteam_08: 1, aiteam_00: 0 }),
    timeout: by('mission_timer', {}),
  };
}

/** A valve test against a value (`FUN_00353fd0`'s tests 1-6, research 104 s1: !=, ==, >, <, >=, <=). */
function test(value: number, operation: number, operand: number): boolean {
  switch (operation) {
    case 1: return value !== operand;
    case 2: return value === operand;
    case 3: return value > operand;
    case 4: return value < operand;
    case 5: return value >= operand;
    case 6: return value <= operand;
    default: return false;
  }
}
/** A condition with the valves named at those values; any other operand (another valve, a zone, a context valve) false. */
const holds = (cs: readonly EffectCondition[], valves: Readonly<Record<string, number>>): boolean => evaluateCondition(cs, (c) => (
  c.kind === 'valve' && !c.context && c.valve in valves ? test(valves[c.valve]!, c.operation, c.operand) : false
));

/** An `IF` chain from `at`: each branch's conditions and ops, and the index past its `endif` (`./roundCues`' walk). */
function chain(ops: readonly EffectOp[], at: number): { branches: { conditions: EffectCondition[]; ops: EffectOp[] }[]; end: number } {
  const branches: { conditions: EffectCondition[]; ops: EffectOp[] }[] = [];
  let depth = 0, i = at;
  for (; i < ops.length; i++) {
    const o = ops[i]!;
    if (depth === 0 && (o.op === 'if' || o.op === 'elseif' || o.op === 'else')) {
      if (o.op === 'if' && i !== at) { depth++; branches[branches.length - 1]!.ops.push(o); continue; }
      branches.push({ conditions: 'conditions' in o ? o.conditions : [], ops: [] });
      continue;
    }
    if (o.op === 'if' || o.op === 'while') depth++;
    if (o.op === 'endif' || o.op === 'endWhile') {
      if (depth === 0) { if (o.op === 'endif') return { branches, end: i + 1 }; continue; }
      depth--;
    }
    branches[branches.length - 1]?.ops.push(o);
  }
  return { branches, end: i };
}

/** A sequence's first `WHILE` and its `END_WHILE`'s index, or null. A gate is a `WHILE` whose body is empty. */
function firstLoop(ops: readonly EffectOp[]): { at: number; end: number } | null {
  const at = ops.findIndex((o) => o.op === 'while');
  if (at < 0) return null;
  let depth = 0;
  for (let i = at + 1; i < ops.length; i++) {
    const o = ops[i]!;
    if (o.op === 'while') depth++;
    if (o.op === 'endWhile') { if (depth === 0) return { at, end: i }; depth--; }
  }
  return null;
}

/**
 * The review's (1) (research 174 s10.11): the seconds `sequence`, run once with `valves` from the moment its loop's
 * branch is taken -- the body of its first `WHILE`, or what follows a gate (a `WHILE` with an empty body: `breach_success`
 * waits so for `mp_winner == 8`, `mission_timer` for `mp_timer == 0`) -- takes before `watcher` is stopped, or null when it
 * never is. Its WAITs add up (a WAIT counted in frames is unread here: null); a `STOP_SEQUENCE`
 * of the watcher stops it at once (`FUN_0025d230` D:L107336-107338); a valve write that releases a gated stopper of the
 * watcher (`mp_winner = 8` for `breach_success`) adds that stopper's own time; a `CALL_SEQUENCE` of a stopper, likewise;
 * a `STOP_SEQUENCE` of itself ends the run. Each `IF` chain takes its first branch that holds.
 */
export function stopAfter(program: EffectProgram, sequence: string, valves: Readonly<Record<string, number>>, watcher: string): number | null {
  return stopRun(program, sequence, valves, watcher, new Set())?.at ?? null;
}

/**
 * Codex (1): `stopAfter`'s stop with its turn on the tick it lands -- `before` the watcher's when the sequence that
 * executes the STOP_SEQUENCE stands earlier than the watcher in the program's file order, `after` it when later (each
 * tick steps the sequences in that order: `FUN_00270220` D:L118639-118647; research 106). On the three breach maps
 * `start` and `bomb_timer` come before the watchers and `breach_success` after them; a write that releases a gated
 * stopper is taken on the same tick when the writer stands before it (`defuse`, `start`, `mission_timer` before
 * `breach_success`). Null when never stopped.
 */
export function stopOf(program: EffectProgram, sequence: string, valves: Readonly<Record<string, number>>, watcher: string): PerimeterStop | null {
  const r = stopRun(program, sequence, valves, watcher, new Set());
  if (!r) return null;
  const order = (name: string): number => program.sequences.findIndex((q) => q.name === name);
  return { after: r.at, turn: order(r.by) < order(watcher) ? 'before' : 'after' };
}

function stopRun(program: EffectProgram, sequence: string, valves: Readonly<Record<string, number>>, watcher: string, seen: ReadonlySet<string>): { at: number; by: string } | null {
  const ops = program.sequences.find((q) => q.name === sequence)?.ops;
  if (!ops || seen.has(sequence)) return null;
  const inner = new Set([...seen, sequence]);
  const loop = firstLoop(ops);
  const body = !loop ? ops : loop.end === loop.at + 1 ? ops.slice(loop.end + 1) : ops.slice(loop.at + 1, loop.end);
  const stoppers = program.sequences.filter((q) => q.name !== watcher && q.ops.some((o) => o.op === 'stopSequence' && o.sequence === watcher));
  const run = (block: readonly EffectOp[], t: number): { stop: { at: number; by: string } | null; t: number; ended: boolean } => {
    for (let i = 0; i < block.length;) {
      const o = block[i]!;
      if (o.op === 'if') {
        const { branches, end } = chain(block, i);
        const b = branches.find((x) => x.conditions.length === 0 || holds(x.conditions, valves));
        if (b) {
          const r = run(b.ops, t);
          if (r.stop !== null || r.ended) return r;
          t = r.t;
        }
        i = end;
        continue;
      }
      if (o.op === 'while') return { stop: null, t, ended: true };            // a loop inside a branch: not walked
      if (o.op === 'wait') { if (o.frames !== null) return { stop: null, t, ended: true }; t += o.seconds; }
      if (o.op === 'stopSequence') {
        if (o.sequence === watcher) return { stop: { at: t, by: sequence }, t, ended: true };
        if (o.sequence === sequence) return { stop: null, t, ended: true };
      }
      if (o.op === 'valve' && !o.context && o.operation === 11) {
        for (const g of stoppers) {
          const gate = firstLoop(g.ops);
          const w = gate && gate.end === gate.at + 1 ? g.ops[gate.at] : undefined;
          const c = w?.op === 'while' && !w.forever && w.conditions?.length === 1 ? w.conditions[0] : undefined;
          if (c?.kind !== 'valve' || c.context || c.valve !== o.valve || c.operation !== 1 || c.operand !== o.operand) continue;
          const d = stopRun(program, g.name, valves, watcher, inner);
          if (d !== null) return { stop: { at: t + d.at, by: d.by }, t, ended: true };
        }
      }
      if (o.op === 'callSequence' && stoppers.some((g) => g.name === o.sequence)) {
        const d = stopRun(program, o.sequence, valves, watcher, inner);
        if (d !== null) return { stop: { at: t + d.at, by: d.by }, t, ended: true };
      }
      i++;
    }
    return { stop: null, t, ended: false };
  };
  return run(body, 0).stop;
}

/** A map's watchers off its MZANIM.ZAR's `objectives` (none when it has no such animation). */
export function perimeterCuesFromArchive(archive: ZAnimArchive): PerimeterCue[] {
  for (const set of archive.sets) for (const a of set.anims) if (a.name === 'objectives') return perimeterCues(decodeEffectProgram(a));
  return [];
}

/**
 * PERIMETER_JOINER_PLACEHOLDER (LATER 2303; research 174 s10.11): a page that joins after a barrier fell hears nothing
 * of it -- the welcome lays the round's world silently (`JOIN_SILENT_READING`) and the valve view takes the world as it
 * then stands as its baseline (`PerimeterValves.rebaseline`). The original replays a joiner's non-zero valves (`FUN_002b4440` D:L156767, research 92
 * s1); whether its watcher then plays a breach that fell before the join is NOT traced. What settles it: a capture of a
 * console joining MP61 after access1 fell (does it post PERIMETER BREACHED and play the music at its start?).
 */
export const PERIMETER_JOINER_PLACEHOLDER = 'silent' as const;

/**
 * REJOIN_DEFUSE_MOMENT_PLACEHOLDER (Codex C85 (4), narrowed by C85b (6); research 174 s10.12): a page welcomed into a
 * defenders' defuse hold takes the defuse's tick from the wire -- the welcome's `objective.detonateTick` (the fuse's
 * end, kept through state 4) less the joiner score's held clock (`clockHeld`, `timeLeft` x TICK_HZ: the remainder
 * `Room.holdClock` takes in the defuse's own step) -- and a replay's fold names its own (`decidedTick`). Only where a
 * datum is missing (no `detonateTick`, or no held score after the welcome) is the watchers' 3 s window left taken as
 * past: a breach inside it is silent on that page. What settles that: the welcome naming the decision's room tick.
 */
export const REJOIN_DEFUSE_MOMENT_PLACEHOLDER = 'past' as const;

/**
 * PERIMETER_TICK_QUANTUM_READING (Codex C85 (1), (4); the delta review's items 1 and 5; research 174 s10.11): a breach
 * (the world's change) and a decision (an event) are each dated by the first snapshot that reflects it -- live, the newest
 * snapshot for a change and the one after it for an event (the room sends a tick's events before its snapshot,
 * `Room.stepRoom`); on a replay, the first recorded snapshot at or after the record (`ReplayClient.perimeterTick`).
 * Neither carries its own tick and a snapshot comes every `TICK_HZ / SNAPSHOT_HZ` ticks, so the watchers' stop can be
 * misjudged by one tick either way -- with ordered, gap-free snapshots only: a snapshot missing (none is dropped in
 * production; the injector's `simulate.loss` can) dates a change by the next one that reflects it, later by the gap,
 * which the one-tick bound does not cover. What settles it: the room naming each change's and each event's tick (a wire
 * change), or a snapshot every tick.
 */
export const PERIMETER_TICK_QUANTUM_READING = 'first-snapshot' as const;

/**
 * The valves a destructible's death executes (its program's `EXECUTE_ACTION`s, research 174 s3: a barrier's death
 * executes its `set_accessN`), in order, each once. The page no longer plays a watcher off a told death (the review's
 * (3): `PerimeterValves`); the dev-disc census of who executes a watcher's valve reads it.
 */
export function deathValves(program: EffectProgram): string[] {
  const out: string[] = [];
  for (const s of program.sequences) for (const o of s.ops) if (o.op === 'executeAction' && !out.includes(o.anim)) out.push(o.anim);
  return out;
}

/**
 * PERIMETER_VALVE_NODES_READING (the review's (3); research 174 s10.11; a reading off the disc, pending review): the page
 * holds no action valve (its runs of the room's programs are presentation, PF.R26), so a watcher's valve is read off the
 * nodes the room's world lays on the page's (`EnvWire`, an accepted snapshot's only: `./net/client` `takeEnv`). Whatever
 * sets a breach map's `set_accessN` -- a barrier's death or MP61's Whiskey strike (`destroy_strike_1` / `hitgate`), both
 * through `EXECUTE_ACTION` -- runs the action whose valve it is (`FUN_002b4e80` D:L157219-157226, matched exactly), and
 * that action's animation (`destroy_accessN`) does, in one step, `IF` its context valve `== 0`: `CALL_SEQUENCE
 * access_destroy` (whose head turns `good_parts` and `di_good` off and `whats_left` on), then the context valve `= 1`
 * (MP61, MP62, MP73 alike). So the valve is non-zero exactly when those nodes stand as the call left them, until the
 * round's reset puts both back (`FUN_002ac0e0`, research 174 s3). Not measured: the frame between the room's change and
 * the page's snapshot (the cue sounds at the snapshot, not at the room's tick).
 */
export const PERIMETER_VALVE_NODES_READING = 'the action\'s guarded valve write, read off the nodes its call turns in the same step' as const;

/** What the valve view reads of the page's world (`./worldState` `WorldState`). */
export interface PerimeterWorld {
  readonly meta: Pick<MapMeta, 'actions' | 'instances'> & Partial<Pick<MapMeta, 'initial'>>;
  program(name: string): SceneProgram | undefined;
  isActive(path: string): boolean;
}

/**
 * `PERIMETER_VALVE_NODES_READING`'s probe of the action whose valve is `valve` (exactly, as `FUN_002b4e80`): the placed
 * nodes, and the state each is left in, that its animation's guarded write comes with -- the `active` commands of that
 * `IF` branch before the context valve's `= non-zero`, and those at the head (before any WAIT or block) of a sequence it
 * calls there. Null where the map has no such action or its animation has no such branch.
 */
export function breachProbe(world: PerimeterWorld, valve: string): { path: string; on: boolean }[] | null {
  const a = world.meta.actions.find((x) => x.valve === valve);
  const lib = a ? world.program(a.anims[0] ?? '') : undefined;
  if (!a || !lib) return null;
  const p = lib.program;
  const nodes = placeRefs(world.meta, p.nodes, lib.search, p.root, a.path, lib.parents);
  const turned = (o: EffectOp, out: { path: string; on: boolean }[]): void => {
    if (o.op !== 'active') return;
    const path = nodes[o.node];
    if (path) out.push({ path, on: o.on });
  };
  for (const seq of p.sequences) {
    for (let i = 0; i < seq.ops.length; i++) {
      const o = seq.ops[i]!;
      if (o.op !== 'if' || o.conditions.length !== 1) continue;
      const c = o.conditions[0]!;
      if (c.kind !== 'valve' || !c.context || c.operation !== 2 || c.operand !== 0) continue;
      const branch = chain(seq.ops, i).branches[0]?.ops ?? [];
      const write = branch.findIndex((x) => x.op === 'valve' && x.context === true && x.operation === 11 && x.operand !== 0);
      if (write < 0) continue;
      const out: { path: string; on: boolean }[] = [];
      for (const x of branch.slice(0, write)) {
        turned(x, out);
        if (x.op !== 'callSequence') continue;
        for (const y of p.sequences.find((q) => q.name === x.sequence)?.ops ?? []) {
          if (y.op === 'wait' || y.op === 'if' || y.op === 'while') break;
          turned(y, out);
        }
      }
      return out.length ? out : null;
    }
  }
  return null;
}

/**
 * The review's (3): the page's view of the action valves (`PERIMETER_VALVE_NODES_READING`), polled once a frame -- each
 * valve whose probe turned from unmet to met since the last poll is a valve made non-zero, for the round audio's
 * watchers (`RoundAudio.perimeter`; a valve no watcher waits on is nothing there). Only the world's state is read, so
 * only what the client accepted counts (a stale round's `sceneDeath` or snapshot is not laid on it). A new world, and a
 * welcome (`rebaseline`: a join, a rejoin), take the world as it stands as the baseline -- silently, as
 * `PERIMETER_JOINER_PLACEHOLDER` holds; a round's reset turns each probe unmet, which plays nothing.
 */
export class PerimeterValves {
  private world: PerimeterWorld | null = null;
  private probes: { valve: string; nodes: { path: string; on: boolean }[] }[] = [];
  private seen: Map<string, boolean> | null = null;
  /** Codex C85 (1): the changes `note` found as the world took them, each with the room's snapshot tick that laid it. */
  private pending: { valve: string; tick: number | null }[] = [];

  /**
   * Codex C85 (1): the world just took a change (its `changed` hook, inside the client's snapshot): the valves it made
   * non-zero are held with `tick` (the snapshot's, `NetClient.heardTick`) for the next `pollTicked`. A world not yet
   * baselined is baselined here, silently.
   */
  note(world: PerimeterWorld, tick: number | null): void {
    this.bind(world);
    const now = this.states(world), was = this.seen;
    this.seen = now;
    if (!was) return;
    for (const p of this.probes) if (now.get(p.valve) && !was.get(p.valve) && !this.pending.some((q) => q.valve === p.valve)) this.pending.push({ valve: p.valve, tick });
  }

  /**
   * A welcome: the world as the welcome laid it (the client lays its environment before its listeners hear it) is the
   * baseline, taken now -- Codex's (3): a breach heard after the welcome and before the next frame is a change, not
   * part of the baseline. With no world yet, the first poll takes it.
   */
  rebaseline(world: PerimeterWorld | null = null, env?: { states: readonly { id: number; active: boolean }[] }): void {
    this.pending = [];
    if (!world) { this.seen = null; return; }
    this.bind(world);
    // The welcome's own environment when it names one (a direct welcome: the same as its world). A lobby adoption does
    // not use it: Codex C85b, the coordinator's ruling, the adoption is the join -- `NetPage` takes the world as adopted
    // (no `env`) once the kept events are replayed, so what the lobby heard during the load stays silent.
    this.seen = env ? this.statesIn(world, env) : this.states(world);
  }

  /**
   * The probes as `env` (`EnvWire`: the whole difference from the opening, `WorldState.apply`) would leave them: a node's
   * own flag as listed, else its opening one (`MapMeta.initial`'s deactivated nodes off), and active only with every
   * ancestor's (`/`, `=`) -- `WorldState.isActive`'s rule over that world.
   */
  private statesIn(world: PerimeterWorld, env: { states: readonly { id: number; active: boolean }[] }): Map<string, boolean> {
    const listed = new Map<string, boolean>();
    for (const st of env.states) { const p = world.meta.instances[st.id]?.path; if (p !== undefined) listed.set(p, st.active); }
    const off = new Set((world.meta.initial ?? []).filter((i) => i.deactivate).map((i) => i.path));
    const own = (p: string): boolean => listed.get(p) ?? !off.has(p);
    const active = (path: string): boolean => {
      for (let p: string | null = path; p !== null;) {
        if (!own(p)) return false;
        const cut = Math.max(p.lastIndexOf('/'), p.lastIndexOf('='));
        p = cut > 0 ? p.slice(0, cut) : null;
      }
      return true;
    };
    return new Map(this.probes.map((pr) => [pr.valve, pr.nodes.every((n) => active(n.path) === n.on)]));
  }

  /**
   * Codex C85, the round turnover: a round's start resets every action valve (`FUN_002ac0e0` with `FUN_002b5510`,
   * research 174 s3; `NetClient.newEpoch` resets the page's world) -- so every probe is unmet at the round's first
   * moment, whatever the last poll saw; a barrier the new round has already breached is then a change.
   */
  roundStart(): void {
    this.pending = [];
    if (this.seen) this.seen = new Map(this.probes.map((p) => [p.valve, false]));
  }

  /** The valves made non-zero since the last poll, in the map's action order. */
  poll(world: PerimeterWorld | null): string[] {
    return this.pollTicked(world).map((p) => p.valve);
  }

  /** `poll` with each valve's room tick where `note` took it (null: found here, between frames). */
  pollTicked(world: PerimeterWorld | null): { valve: string; tick: number | null }[] {
    if (!world) return [];
    this.bind(world);
    const held = this.pending;
    this.pending = [];
    const now = this.states(world);
    const was = this.seen;
    this.seen = now;
    if (!was) return held;
    const found = this.probes.filter((p) => now.get(p.valve) && !was.get(p.valve) && !held.some((h) => h.valve === p.valve)).map((p) => ({ valve: p.valve, tick: null }));
    return [...held, ...found];
  }

  /** The probes of `world`'s actions, made once a world (a new world: no baseline yet). */
  private bind(world: PerimeterWorld): void {
    if (world === this.world) return;
    this.world = world;
    this.probes = [];
    this.pending = [];
    for (const a of world.meta?.actions ?? []) {                   // a page's fake world may carry none
      if (this.probes.some((p) => p.valve === a.valve)) continue;
      const nodes = breachProbe(world, a.valve);
      if (nodes) this.probes.push({ valve: a.valve, nodes });
    }
    this.seen = null;
  }

  private states(world: PerimeterWorld): Map<string, boolean> {
    return new Map(this.probes.map((p) => [p.valve, p.nodes.every((n) => world.isActive(n.path) === n.on)]));
  }
}
