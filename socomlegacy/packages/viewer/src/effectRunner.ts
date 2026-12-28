import { GameFrameAccumulator, type EffectCondition, type EffectOp, type EffectProgram } from '@s2u/scene';
import { ZANIM_CAMERA_INDOORS, ZANIM_PLAYER_INDOORS } from '@s2u/sound';
import { evaluateCondition } from './roundCues';

/**
 * The zAnim sequencer for the effect animations (socomlegacy/docs/research/89 §1), as `CZAnimMain` runs a sequence: each tick
 * a sequence steps its commands from its program counter -- a command's tick answers done (the next command runs in
 * the same tick) or not yet (the sequence resumes there next tick). The sequences of an animation run side by side;
 * the animation ends when every sequence has run off its end, or on `FAIL`.
 *
 * - **IF / ELSEIF / ELSE / ENDIF** nest (77 §9): a false condition skips to the next branch of its own level; the end
 *   of a taken branch skips to its `ENDIF`. An `IF`'s conditions are its sub-commands; the effects' are
 *   `RANDOM_WEIGHT` (`rand() / 2^31 <= p`), `RANGE_TEST` and `VALVE`, which `host.test` answers, folded through the
 *   `EXPRESSION` operators between them as the menus' `IF` does -- the same `FUN_0025e7a0` / `FUN_0025e960` (LATER 310;
 *   research 89 §18, 106 §3). Two operands with no operator between them: the first decides and the second is not
 *   asked; the original then runs the rest of the tokens as statements when it holds (D:L108375-108379), which is not
 *   modelled (ruling R1): the disc's one pair, MP64's `bugs_flying` (`set 0 cmd 66 set 0 cmd 72`, where M51's copy has
 *   an OR), read false while both were unread; since INV-RAIN F3 its first operand, `CAMERA_INDOORS`, decides it
 *   (`indoorsOperand`; `tools/test/effectConditionSweepDisc.test.ts`).
 * - **WAIT** holds for its seconds, or its frames (LATER 1426: begun and ticked in one call, the leftover handed on); **LOOP** returns to the sequence's start (forever at -1, as the
 *   flash's `fire_fix` does until `STOP_SEQUENCE` ends it); **STOP_SEQUENCE** ends a named sequence.
 * - **FOR_CHILDREN ... END_FOR_CHILDREN** (XR-04; research 213 s2.3): the block is skipped whole -- its body never runs,
 *   not even once on the unbound loop variable. Its one use on the sprint maps is the debris flight (Crossroads' bridges
 *   and bases: each part reparented, turned on and flown by `flyparts`), which no page draws yet (H99, ruling PF.R29).
 * - Everything else is the host's (`EffectHost.begin`): a node's state, a sound, a particle source, a call, which
 *   answer at once, and the timed ones -- `OBJECT_MOTION`, `OBJECT_MOTION_FROM_TO` and (PB-9b) `OBJECT_OPACITY_FROM_TO`
 *   (`opacityTick`) -- which return a tick that the sequence waits on.
 * - **The cleanup sequence** (PB-9b, research 284 s3; `EffectProgram.cleanup`, `Anim_Params`' fourth offset): never
 *   started with the others; run once, with a 1.0 s step, when the animation ends -- stopped (`STOP_ANIMATION`, its
 *   owner), failed, or every sequence run off its end (`FUN_0026ff20(5)` -> `FUN_0026d870` D:L117101-117127, D:L118599;
 *   from `FUN_002707c0` D:L118878 and `FUN_00270220`). The bases' pulses turn their outline off there.
 */

/**
 * A timed command's own tick: true when it is done, false while it runs; a number when it is done with that much of
 * the tick left over, which the sequence's next command takes in the same tick (`FUN_0025f880` writes the rest back
 * through its dt, D:L108819-108822).
 */
export type OpTick = (dt: number) => boolean | number;

/**
 * `OBJECT_OPACITY_FROM_TO`'s run (PB-9b; research 284 s3, research 141 R141.12): the begin (`FUN_0025f960`
 * D:L108835-108847) writes `from` through `set` now; the returned tick (`FUN_0025f880` D:L108804-108832) adds `rate` x
 * dt while the command's time lasts -- the elapsed time plus this tick not past `seconds` -- and once it is past, writes
 * `to` and answers the rest of the tick. A tick of 0 writes nothing (the value it would write is the one it holds).
 */
export function opacityTick(op: Extract<EffectOp, { op: 'opacity' }>, set: (opacity: number) => void): OpTick {
  let value = op.from, elapsed = 0;
  set(value);
  return (dt) => {
    if (op.seconds < dt + elapsed) {
      const rest = dt - (op.seconds - elapsed);
      set(op.to);
      return rest;
    }
    elapsed += dt;
    if (dt === 0) return false;
    value += op.rate * dt;
    set(value);
    return false;
  };
}

/**
 * ZANIM_UNREAD_OPERAND_PLACEHOLDER (LATER 310, ruling R2 as narrowed by the review's F1; research 89 §18; narrowed again
 * by INV-RAIN F3, research 89 §21): an IF / ELSEIF operand the reader keeps as an undecoded command (`EffectCondition`
 * `other`) that no host answers from a source -- on the disc, set 0 command 70 (numbered past the base set's
 * `FUN_0025bc20` registrations) and set 1's and set 2's. Set 0's 66 (`CAMERA_INDOORS`) and 72 (`PLAYER_INDOORS`) are
 * answered (`indoorsOperand`) by a host that answers them (`EffectHost.answersIndoors`) and are not unread there. A condition holding one is folded with every answer of its unread operands, true and false
 * (its sourced operands asked once each, in order): where every answer gives one result, the sourced operands decide it
 * and it stands (Corpse_Found's `set 2 cmd 33 OR valve_aware == 1` at valve_aware 1, D:L108398-108402); where the unread
 * answer turns it, the condition keeps the runner's result before the fold, false -- so the fold's `NOT` cannot turn
 * an unread answer into a taken branch (`shell_smoke_med`'s `NOT set 0 cmd 70`, the camera checks' `NOT set 0 cmd 72`).
 * An unread command's tick may also act (the original runs every operand, D:L108380, D:L108389): neither form models
 * that. Settled by reading those commands' registering modules and their ticks.
 */
export const ZANIM_UNREAD_OPERAND_PLACEHOLDER = 'decidedElseFalse' as const;

/**
 * Unread operands a condition is tried over (2^n answers); past it, the pre-fold false. A bound of the port's: the disc's
 * conditions stay under it (`tools/test/effectConditionSweepDisc.test.ts`).
 */
const UNREAD_TRIED_MAX = 8;

/**
 * INV-RAIN F3 (research 89 §21, research 81 §10): set 0's `CAMERA_INDOORS` (66) and `PLAYER_INDOORS` (72), which the host
 * answers from the floor's `m_inside` (`EffectHost.test`; `effects.ts`): 'camera', 'player', or null for any other
 * operand. The numbering is `FUN_002ad290`'s registration order (`@s2u/sound` `catalog.ts`).
 */
export function indoorsOperand(c: EffectCondition): 'camera' | 'player' | null {
  if (c.kind !== 'other' || c.set !== 0) return null;
  return c.cmd === ZANIM_CAMERA_INDOORS ? 'camera' : c.cmd === ZANIM_PLAYER_INDOORS ? 'player' : null;
}

/**
 * An operand `host` does not answer from a source (`ZANIM_UNREAD_OPERAND_PLACEHOLDER`): set 0's 66 and 72 aside only on
 * a host that answers them (`EffectHost.answersIndoors`: the effect runner's, `./effects`). On any other -- the world's
 * display runs (`./worldState`), the doors' and the gates' -- they stay unread, as before INV-RAIN F3: answered there as
 * the host's false, Frostfire's camera-state scripts took their outdoor branch on every pass and played the beds and
 * gusts the audio's layers own (`GameAudio` `crossBeds`; the v0.4.12 shards' doors and footsteps reds).
 */
const unreadOperand = (c: EffectCondition, host: EffectHost): boolean =>
  c.kind === 'other' && (host.answersIndoors !== true || indoorsOperand(c) === null);

/** `FUN_0026d870`'s step for a guard or a cleanup sequence: one 1.0 s tick (D:L117118). */
const CLEANUP_DT = 1.0;

export interface EffectHost {
  /** Starts a command; a function is its tick (the sequence waits until it answers true), anything else is done. */
  begin(op: EffectOp, run: EffectRun): OpTick | void;
  /**
   * A condition of an `IF` other than a random weight -- set 0's `CAMERA_INDOORS` / `PLAYER_INDOORS` among them when
   * `answersIndoors` (`indoorsOperand`); an unread operand is never asked.
   */
  test(c: EffectCondition, run: EffectRun): boolean;
  /**
   * INV-RAIN F3: whether `test` answers set 0's `CAMERA_INDOORS` (66) and `PLAYER_INDOORS` (72) from a source (the
   * effect runner's host, `./effects` `indoors`). Absent: they are unread operands here (`ZANIM_UNREAD_OPERAND_PLACEHOLDER`).
   */
  readonly answersIndoors?: boolean;
  /** `FUN_0025dcf0`: a unit draw, `rand() / 2^31`, for this run (`RANDOM_WEIGHT`, a `WAIT`'s range). */
  random(run: EffectRun): number;
  /**
   * LATER 2025 (2): the animation's end (`FUN_0026ff20(5)`: stopped, failed, or every sequence run off its end), once,
   * before its cleanup sequence (D:L118572, then D:L118599) -- where `FUN_0026fd20` D:L118430-118478 (r0004 `FUN_00270c20` D4:L125047-125095) stops the
   * sound slots a `SOUND` marked stop-on-exit (flag 0x200; `@s2u/scene` `SOUND_STOP_ON_EXIT`). Absent: nothing.
   */
  ended?(run: EffectRun): void;
}

/**
 * WAIT_EQUALITY_HOLD_READING (LATER 1426; research 89 s1, research 101; reading, pending review): the margin a timed
 * WAIT's hold takes. The original holds while dt + elapsed <= seconds (r0004 0x25f810-0x25f864) -- equality holds, the
 * end strictly after the seconds. The port sums the wait's elapsed time with a compensated (Neumaier) sum in double and
 * holds while elapsed + dt <= seconds + this margin, so a sum within rounding of the seconds counts as equality. The
 * margin sits ~1,300x above the sum's largest error over the disc's plain sequences (7.4e-13, MP62 `destroy_strike_1`'s
 * 961 ticks, the first 16 s WAIT; 1.4e-13 over MP6 `f18contrail`'s 600,001) and ~6x under the smallest stored f32 gap
 * below a k/60 (5.96e-9 over every timed WAIT value on the disc, the 0.35 s wait), and every end lands strictly after
 * the seconds, as the original's does -- except that the port holds one tick past the original if the exact sum lands
 * in (s, s+1e-9]. The 6x margin was measured on the PLAIN chains; the 1,137 non-plain sequences (a host's timed
 * command sets the phase) are not covered by the census. The target is the original's
 * observable end, not its f32 arithmetic on a grid it never ran (its dt is the game frame). Refused, measured
 * (`test/effectWaitCensus.devdisc.test.ts` against the exact rule on the stored f32 values): the f32 sum and compare
 * (98 later / 130 same / 28 earlier against the port before; ~61% of the k/60 waits ended at tick k, before the
 * original could); a plain double sum with a 1e-6 margin (243 of 256: 13 stored values just below k/60 held as
 * equality, a tick late). Settled by a capture of a whole-sixtieth wait's end against the room's grid.
 */
export const WAIT_EQUALITY_HOLD_READING = 1e-9;

/**
 * COUNTED_WAIT_FRAME_READING (LATER 1426 Q2; research 89 s1, research 101; reading, pending review): a counted WAIT (flag
 * 0x10) counts the original's game frames (525/15734 s, `@s2u/scene` `GAME_FRAME_DT`) -- the owner's ruling H494
 * (2026-12-13, R2503: "scripted WAIT timing in the ORIGINAL's game frames"); before it, the port's ticks (1/60 s in the
 * room, the display's frame on the page). The original's count: the begin zeroes it (`FUN_0025ed50` D:L108436-108438;
 * r0004 `FUN_0025f8c0` D4:L114865-114867), each tick adds one, the begin's tick the first, done once it is greater than
 * its limit (r0004 0x25f868-0x25f8b0, r0001 0x25ecf8-0x25ed44: ELF bytes, in neither decompiled export; research 89
 * s1.1), its tick once a game frame. The port: the begin's tick is the first; each game frame of the runner's time after it adds one, through
 * the shared accumulator (`GameFrameAccumulator`: a frame due on its boundary counted, at most `GAME_FRAME_MAX_STEPS` a
 * tick -- a stalled tick is stretched, as the console stretches a frame, not caught up); dt is never touched. On a game
 * frame's grid it ends N ticks after its begin, as the original; on the room's 1/60 grid 100 frames end on tick 201.
 * The reading is the begin's alignment: the original's begin falls on its frame grid, the port's within a tick.
 */
export const COUNTED_WAIT_FRAME_READING = 'the original\'s game frame, counted from the begin tick (H494)' as const;

/**
 * ZANIM_TIMELESS_STEP_READING (the while-census review's finding 2, 2026-12-04; research 89 s1.1, s16; reading, pending
 * review): the original's stepper `FUN_00269da0` D:L114884-114891 (r0004 0x26a970) runs a command with no dt left
 * (dt <= 0) only when its header carries the timeless bit (bit 17; `@s2u/scene` `ZAnimCommand.timeless`) and ends the
 * tick before one without it; the menus' runtime models it (`@s2u/ui` zanimRuntime). This runner does not: an `EffectOp`
 * carries no bit, and every command runs at dt 0 -- the start's `update(0)`, and the rest of a tick a timed command spent
 * whole. MP81's `track_sound` is untouched by it (its twelve commands all carry the bit: the disc through
 * `parseAnimSets`, `sceneSoundMp81.devdisc.test.ts`), so the crane's start / stop cadence stands; `crane_onoff_N`'s
 * `hookN_moving` writes and its `ai::` commands do not carry it (when the valve flips after a press: the crane-sound read
 * s6). Settled by carrying the bit on the op and a census of what then moves on every map.
 */
export const ZANIM_TIMELESS_STEP_READING = 'every command runs at dt 0' as const;

/** A running WAIT (LATER 1426): its seconds and elapsed time (a compensated sum), or its frame limit and count. */
interface WaitState {
  seconds: number;
  elapsed: number;
  /** The compensation term of `elapsed`'s Neumaier sum. */
  comp: number;
  frames: number | null;
  count: number;
  /** H494 (COUNTED_WAIT_FRAME_READING): a counted wait's game frames since its begin tick; null for a timed one. */
  gameFrames: GameFrameAccumulator | null;
}

interface SeqState {
  pc: number;
  done: boolean;
  /** A running timed command's tick. */
  tick: OpTick | null;
  /** A running WAIT. */
  wait: WaitState | null;
  loops: number;
  loopTime: number;
}

/**
 * Where the ops of one sequence jump: an IF/ELSEIF/ELSE's next branch, every branch opener's ENDIF, and a WHILE's
 * END_WHILE (`end`) and back (`next` of the END_WHILE).
 */
function branchTable(ops: readonly EffectOp[]): { next: Int32Array; end: Int32Array } {
  const next = new Int32Array(ops.length).fill(-1), end = new Int32Array(ops.length).fill(-1);
  const stack: number[][] = [];
  const loops: number[] = [], children: number[] = [];
  ops.forEach((o, i) => {
    if (o.op === 'forChildren') children.push(i);
    else if (o.op === 'endForChildren') {
      const f = children.pop();
      if (f !== undefined) end[f] = i;
    } else if (o.op === 'while') loops.push(i);
    else if (o.op === 'endWhile') {
      const w = loops.pop();
      if (w !== undefined) { end[w] = i; next[i] = w; }
    } else if (o.op === 'if') stack.push([i]);
    else if (o.op === 'elseif' || o.op === 'else') {
      const top = stack[stack.length - 1];
      if (!top) return;
      next[top[top.length - 1]!] = i;
      top.push(i);
    } else if (o.op === 'endif') {
      const top = stack.pop();
      if (!top) return;
      next[top[top.length - 1]!] = i;
      for (const j of top) end[j] = i;
    }
  });
  return { next, end };
}

/**
 * The Forge layout's own programs, as `./forge/placedAccess` `scriptPrograms` names them -- an effect object's, the map
 * script's, a damage trigger's, a switch's (`forge_<kind>_run`): the game valves a world keeps for them
 * (`./worldState` `setKeptValve`, PR #5 B2). PR #5 B1 also had only these test a WHILE's condition; since LATER 1347 /
 * 2025 (2) every program does (`EffectRun`'s WHILE: the original's `FUN_0025e630` tests no kind of program).
 */
export const isForgeScriptProgram = (name: string): boolean => /^forge_(?:map_script|object_\d+|trigger_\d+|switch_\d+)_run$/.test(name);

/** One playing effect animation. */
export class EffectRun {
  private readonly seqs: SeqState[];
  private readonly tables: { next: Int32Array; end: Int32Array }[];
  private failed = false;
  /** PB-9b: its end has run (the cleanup sequence once). */
  private ended = false;
  /** Seconds since it started. */
  time = 0;

  constructor(readonly program: EffectProgram, private readonly host: EffectHost, readonly context: unknown = null) {
    this.tables = program.sequences.map((s) => branchTable(s.ops));
    // Research 448 (a reading, pending review): the start runs the activation-1 sequences only (`FUN_0026ae20`
    // D:L115457-115509 puts every other in state 1, which `FUN_00269da0` D:L114845-114910 never steps); any other
    // waits for a start by name -- its animation's `CALL_SEQUENCE` here (the original's `OBJECT_MOTION` material and the
    // game's AI starts reach one too; no port host calls `callSequence` today) -- `FUN_00269b00` D:L114701-114760. An animation none of whose
    // sequences runs ends at once (`FUN_00269cc0`: state 1 is not running; D:L118642-118654). Was research 89 §12's
    // "one no call names runs from the start", which took Desert Glory's burn-barrel light (bugs intake v0423 s5).
    // `Anim_Params`' guard sequences (`EffectProgram.guards`: offsets +0x10/+0x12/+0x14, `shell_eject`'s range test)
    // keep the port's run from the start unless a CALL_SEQUENCE names them, as before; their own timing is not this rule.
    const called = new Set<string>();
    for (const s of program.sequences) for (const o of s.ops) if (o.op === 'callSequence') called.add(o.sequence);
    const guards = new Set(program.guards ?? []);
    // PB-9b: the cleanup sequence waits for the end (`EffectProgram.cleanup`).
    this.seqs = program.sequences.map((s, i) => ({
      pc: 0,
      done: i === program.cleanup || (s.activation !== 1 && !(guards.has(i) && !called.has(s.name))),
      tick: null, wait: null, loops: 0, loopTime: 0,
    }));
  }

  /**
   * `CALL_SEQUENCE`: the named sequence starts again from its top. `caller`, the sequence making the call, is left as it
   * is: it is running, and the original starts only an idle one (`FUN_00269b00` D:L114701-114760; the wider rule, LATER
   * 1195).
   */
  callSequence(name: string, caller = -1): void {
    this.program.sequences.forEach((s, i) => {
      if (s.name !== name || i === this.program.cleanup || i === caller) return;
      Object.assign(this.seqs[i]!, { pc: 0, done: false, tick: null, wait: null, loops: 0, loopTime: 0 });
    });
  }

  /** Paused (`PAUSE_ANIMATION`): alive -- its sources emit, its nodes stay -- with nothing run. */
  paused = false;

  get finished(): boolean {
    return this.failed || (!this.paused && this.seqs.every((s) => s.done));
  }

  /** Stops the whole animation (`FAIL`, or its owner); PB-9b: its cleanup sequence runs, once (`end`). */
  stop(): void {
    this.failed = true;
    this.end();
  }

  /**
   * PB-9b: the animation's end (`FUN_0026ff20(5)`): its cleanup sequence (`EffectProgram.cleanup`) from its top, one
   * 1.0 s step (`FUN_0026d870` D:L117101-117127, called at D:L118599), once.
   */
  private end(): void {
    if (this.ended) return;
    this.ended = true;
    // LATER 2025 (2): the stop-on-exit slots first -- `FUN_0026ff20` calls `FUN_0026fd20` (D:L118572) before the cleanup
    // sequence's `FUN_0026d870` (D:L118599); Codex's crane review.
    this.host.ended?.(this);
    const i = this.program.cleanup;
    const seq = i === undefined ? undefined : this.program.sequences[i];
    if (i !== undefined && seq) {
      Object.assign(this.seqs[i]!, { pc: 0, done: false, tick: null, wait: null, loops: 0, loopTime: 0 });
      const failed = this.failed;
      // A WAIT under one CLEANUP_DT in a cleanup sequence now passes within this single step, and the commands after it
      // run (this follows the dispatcher's begin-then-tick); no disc cleanup sequence holds a WAIT (pinned in
      // test/effectRunnerWait.test.ts).
      this.failed = false;                             // the cleanup's own commands run though the animation stopped
      this.step(i, seq.ops, CLEANUP_DT);
      this.failed = failed;
      this.seqs[i]!.done = true;
    }
  }

  /** Ends the sequence named `name` (`STOP_SEQUENCE`). */
  stopSequence(name: string): void {
    this.program.sequences.forEach((s, i) => { if (s.name === name) this.seqs[i]!.done = true; });
  }

  /** One tick of `dt` seconds for every sequence (the first tick with `dt` 0 runs the timeless commands at once). */
  update(dt: number): void {
    if (this.finished || this.paused) return;
    this.time += dt;
    this.program.sequences.forEach((seq, i) => this.step(i, seq.ops, dt));
    if (this.finished) this.end();                   // PB-9b: run off its end (or failed): the cleanup
  }

  private step(index: number, ops: readonly EffectOp[], dt: number): void {
    const s = this.seqs[index]!, table = this.tables[index]!;
    let budget = 512;                               // a runaway guard: a sequence that loops without waiting
    while (!s.done && !this.failed && budget-- > 0) {
      if (s.tick) {
        const done = s.tick(dt);
        if (done === false) return;
        s.tick = null;
        dt = typeof done === 'number' ? done : 0;      // PB-9b: a tick's rest goes on (`FUN_0025f880`)
        s.pc++;
        continue;
      }
      if (s.wait) {
        // LATER 1426 (research 89 s1; reading, pending review): the WAIT's tick, r0004 0x25f7c0-0x25f8bc (r0001's at
        // 0x25ec50-0x25ed4c; the menus' copy `@s2u/ui` zanimRuntime, research 106). Timed: held while dt + elapsed is at or
        // under the seconds (equality holds; WAIT_EQUALITY_HOLD_READING), the whole dt spent; once past, done with
        // dt - max(0, seconds - elapsed) handed to the next command in the same tick. Counted: one on its begin tick, then
        // one a game frame of this runner's time (H494), done once the count passes its limit, dt untouched
        // (COUNTED_WAIT_FRAME_READING).
        const w = s.wait;
        if (w.frames === null) {
          const sum = w.elapsed + dt;
          const comp = w.comp + (Math.abs(w.elapsed) >= Math.abs(dt) ? (w.elapsed - sum) + dt : (dt - sum) + w.elapsed);
          if (sum + comp <= w.seconds + WAIT_EQUALITY_HOLD_READING) { w.elapsed = sum; w.comp = comp; return; }
          dt = Math.max(0, dt - Math.max(0, w.seconds - (w.elapsed + w.comp)));
        } else {
          // H494: the begin's tick is the first; each game frame of this runner's time after it adds one
          w.count = w.count === 0 ? 1 : w.count + (w.gameFrames ? w.gameFrames.advance(dt) : 1);
          if (w.count <= w.frames) return;
        }
        s.wait = null;
        s.pc++;
        continue;
      }
      if (s.pc >= ops.length) { s.done = true; return; }
      const op = ops[s.pc]!;
      switch (op.op) {
        case 'if': case 'elseif': {
          // Reached in order an ELSEIF closes a taken branch: on to the ENDIF.
          if (op.op === 'elseif') { s.pc = table.end[s.pc]! >= 0 ? table.end[s.pc]! + 1 : s.pc + 1; continue; }
          s.pc = this.branch(ops, table, s.pc);
          continue;
        }
        case 'else': s.pc = table.end[s.pc]! >= 0 ? table.end[s.pc]! + 1 : s.pc + 1; continue;
        case 'endif': s.pc++; continue;
        case 'wait': {
          // LATER 1426: the begin (r0004 0x25f8c0-0x25f948; `FUN_0025ed50` D:L108436-108447) -- the count zeroed, a random
          // range drawn once over the seconds -- and the dispatcher calls the tick in the same call (r0004
          // 0x26b32c-0x26b388; `FUN_0026a6e0` D:L115199-115211): on round the loop, with this tick's dt.
          s.wait = op.frames !== null
            ? { seconds: 0, elapsed: 0, comp: 0, frames: op.frames, count: 0, gameFrames: new GameFrameAccumulator() }   // H494
            : { seconds: op.seconds + (op.range ? op.range * this.host.random(this) : 0), elapsed: 0, comp: 0, frames: null, count: 0, gameFrames: null };
          continue;
        }
        case 'loop': {
          s.loops++;
          s.loopTime += dt;
          const doneLooping = (op.count !== null && op.count !== -1 && s.loops >= op.count) || (op.seconds !== null && s.loopTime >= op.seconds);
          if (doneLooping) { s.pc++; continue; }
          s.pc = 0;
          return;                                   // once a tick: the sequence runs again from its start next tick
        }
        case 'stopSequence': this.stopSequence(op.sequence); s.pc++; continue;
        case 'callSequence': this.callSequence(op.sequence, index); s.pc++; continue;
        case 'pauseAnimation':
          // Index 0 (`NA`) names the animation itself (the torches'): paused, it stays alive with its sources.
          if (op.anim === this.program.name || op.anim === 'NA') { this.paused = true; s.pc++; return; }
          this.host.begin(op, this);
          s.pc++;
          continue;
        case 'while': {
          // `FUN_0025e630` D:L108131-108146 (r0004 `FUN_0025f1a0` D4:L114560-114575, the same text): flag 1 always goes on
          // (the ripples' endless loop); otherwise its condition, an IF's tokens (`holds`, `FUN_0025e960`), tested each time
          // END_WHILE brings it back -- held, into the body; not, past END_WHILE (the pc to the u16 at +6, `FUN_0026a870`
          // D:L115229-115237; the structural pairing gives the same target on every disc WHILE, pilot/reads/while-census
          // s2). The function tests no kind of program, so a disc program's conditional WHILE is tested as a Forge
          // script's is (LATER 1347, 2025 (2); was PR #5 B1's Forge-only gate, which took a disc program's as false -- MP81's
          // `sound_hook_N` never looped on `hookN_moving`). A WHILE with no tokens read stays false; an unread operand keeps
          // it false (`ZANIM_UNREAD_OPERAND_PLACEHOLDER`, `holds`).
          const enter = op.forever || (op.conditions !== undefined && op.conditions.length > 0 && this.holds(op.conditions));
          s.pc = enter || table.end[s.pc]! < 0 ? s.pc + 1 : table.end[s.pc]! + 1;
          continue;
        }
        case 'endWhile': {
          const back = table.next[s.pc]!;
          if (back < 0) { s.pc++; continue; }
          s.pc = back;
          return;                                   // once a tick
        }
        // XR-04: the loop over a node's children is not run (research 213 s2.3; H99): on past its END_FOR_CHILDREN.
        case 'forChildren': s.pc = table.end[s.pc]! >= 0 ? table.end[s.pc]! + 1 : ops.length; continue;   // unpaired: nothing after it runs
        case 'endForChildren': s.pc++; continue;
        case 'fail': this.stop(); return;
        default: {
          const tick = this.host.begin(op, this);
          if (typeof tick === 'function') { s.tick = tick; continue; }
          s.pc++;
          continue;
        }
      }
    }
  }

  /** From an IF at `at`: the first branch whose conditions hold, or the ELSE, or past the ENDIF. */
  private branch(ops: readonly EffectOp[], table: { next: Int32Array; end: Int32Array }, at: number): number {
    let i = at;
    for (;;) {
      const op = ops[i]!;
      if (op.op === 'else') return i + 1;
      if (op.op === 'endif') return i + 1;
      if ((op.op === 'if' || op.op === 'elseif') && this.holds(op.conditions)) return i + 1;
      const n = table.next[i]!;
      if (n < 0) return ops.length;
      i = n;
    }
  }

  private holds(conditions: readonly EffectCondition[]): boolean {
    const ask = (c: EffectCondition): boolean => (c.kind === 'random' ? this.host.random(this) <= c.p : this.host.test(c, this));
    // `FUN_0025e960` (research 106 §3, 179 s9.9): the operands folded left to right through the EXPRESSION operators
    // between them (2 AND, 3 OR, 1 NOT, 4/5 a group), the same evaluator as the round's cues. Was every token's truth,
    // which read an operator as false: Enowapi's `woodgate == 0 OR woodgate2 == 0` never held (MAP-07).
    const unread = conditions.filter((c) => unreadOperand(c, this.host));
    if (!unread.length) return evaluateCondition(conditions, ask);
    // ZANIM_UNREAD_OPERAND_PLACEHOLDER (LATER 310, R2 as narrowed): each sourced operand asked once, in order, as the fold
    // reaches it; the fold tried with every answer of the unread ones. One result: the sourced operands decide it.
    // Two: the unread answer turns it, and the condition keeps the pre-fold result, false.
    if (unread.length > UNREAD_TRIED_MAX) return false;
    const bit = new Map(unread.map((c, i) => [c, i]));
    const known = new Map<EffectCondition, boolean>();
    const results = new Set<boolean>();
    for (let m = 0; m < 2 ** unread.length; m++) {
      results.add(evaluateCondition(conditions, (c) => {
        const b = bit.get(c);
        if (b !== undefined) return ((m >> b) & 1) === 1;
        if (!known.has(c)) known.set(c, ask(c));
        return known.get(c)!;
      }));
    }
    return results.size === 1 ? results.has(true) : false;
  }
}
