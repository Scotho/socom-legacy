import { eliminationWatchS, modeRules, type GameType } from '../src/net/rules';
import { TICK_HZ } from '../src/sim';

/**
 * LATER 2485 (issue #1088; PRODUCT track, a test instrument, never shipped): whether the room watches for an elimination
 * now -- the condition `Room.clock` itself tests in play (match `src/room.ts`, its PF-12 branch): the round's ticks since
 * its start (`state.startedAt`) at or past the map's game type's `start` waits (`../src/net/rules.ts` `eliminationWatchS`
 * of `modeRules`: 5 + 10 s on BREACH), the bomb not planted where the mode's `switch_timer` stops `start`
 * (`plantedStopsClock`), and `start` not stopped by an extraction (`ExtractionAuthority.startStopped`). Read only: nothing
 * of the room is written. `./escortHarness.ts`'s `watch` op answers with it, so `breachLines.spec.ts` waits on the room's
 * own state where it slept a fixed 20 s of wall clock; `test/breachWatch.test.ts` holds it to the room's own decision.
 */
export interface EliminationWatch {
  /** The room's tick. */
  tick: number;
  /** The room's phase (`state.phase`), null with none. */
  phase: string | null;
  /** The round's ticks since its start, in play; null outside it. */
  since: number | null;
  /** The mode's elimination watch, in seconds (`eliminationWatchS`). */
  watchS: number;
  /** The room's clock would decide an elimination at this tick. */
  watching: boolean;
}

/** The parts of a `Room` read (its own fields, private to it: a harness reads them as an instrument). */
export interface WatchedRoom {
  tick: number;
  state?: { phase?: string; startedAt?: number } | null;
  map?: { gameType?: number } | null;
  bomb?: { planted?: boolean } | null;
  extraction?: { startStopped?: () => boolean } | null;
}

/** `room` a `Room` (its fields private to it, so taken as any object and read as `WatchedRoom`) or a hand-built one. */
export function eliminationWatch(given: object): EliminationWatch {
  const room = given as WatchedRoom;
  const mode = modeRules((room.map?.gameType ?? 5) as GameType);
  const watchS = eliminationWatchS(mode);
  const phase = room.state?.phase ?? null;
  const since = phase === 'play' && typeof room.state?.startedAt === 'number' ? room.tick - room.state.startedAt : null;
  const watching = since !== null && since >= watchS * TICK_HZ
    && !(mode.plantedStopsClock && room.bomb?.planted === true)
    && !(room.extraction?.startStopped?.() ?? false);
  return { tick: room.tick, phase, since, watchS, watching };
}
