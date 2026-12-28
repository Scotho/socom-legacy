import type { AssetSource } from '@s2u/archive';
import type { SimKits } from '../../viewer/src/loadout';
import type { SimMap, SimSkeleton } from '../../viewer/src/simMap';
import type { RosterSkeletons } from './forgeSimMap';
import type { Room, RoomOptions, RoundOverReport } from './room';
import type { SeatExtension } from './seatExtension';
import type { GameSeat } from './server';
import type { SeatSignals } from './stats/roomResults';

/**
 * PSYNC-3 (product track, a service adaptation with no original): what a match process takes from the edition it is started
 * as. The file that is started chooses it (`main.ts` ours, `publicMain.ts` the one people run themselves), never a
 * setting. Types only; every part is required, and one with nothing to give says so with a null of its own.
 */
export interface MatchEdition {
  readonly name: 'hosted' | 'public';
  /**
   * A launch of this entry that is no game: its run, answering the process's exit code; null for a game. Asked once, before
   * the pipe is looked at.
   */
  otherLaunch(env: Env, log: Log): Promise<number> | null;
  /** What a round's result carries by account beside the round itself; `accountOf` names a seat's account. */
  roundData(report: Pick<RoundOverReport, 'signals'>, accountOf: (seat: number) => number | null): Record<string, SeatSignals> | undefined;
  readonly seasonalMap: SeasonalMap;
  /**
   * The edition's own part of an admit, read off the message (`pipe.ts`), then off what it answered (`game.ts`): the same
   * both times; null: none.
   */
  seatExtension(admit: object): SeatExtension | null;
  /** The server's observer, made once at the start; null: none. `served`: the server's own directories. */
  observer(at: { env: Env; log: Log; now?: () => number; served: readonly string[] }): ServerObserver | null;
}

type Env = Readonly<Record<string, string | undefined>>;
type Log = (entry: Record<string, unknown>) => void;

/** The seasonal map's files and its room, over the stock map's. */
export interface SeasonalMap {
  /** Resolves when this process has its files, whole; else rejects. */
  ready(): Promise<void>;
  load<S extends RosterSkeletons<SimSkeleton>>(source: AssetSource, path: string, revision: string, home: { map: SimMap; skeleton: S; kits: SimKits | null }): Promise<{ map: SimMap; skeleton: S }>;
}

/** A seat that joined, as the server names it. */
export interface SeatJoined {
  /** The seat's id in its room. */
  id: number;
  /** The room's label, its match's key. */
  matchId: string;
  build: string;
}

/**
 * The edition's observer, told by the server (`server.ts`). A session is the server's own object.
 * Nothing it does may throw into the server or hold a callback up.
 */
export interface ServerObserver {
  /** For a game's room about to be made, by its key: the room's option, and `made` with the room once it stands. */
  room(key: string): { readonly options: Required<Pick<RoomOptions, 'tap'>>; made(room: Room): void };
  /** A game seat joined: its session, its room and the seat. */
  joined(session: object, room: Room, seat: GameSeat, at: SeatJoined): void;
  /** The session's socket closed, after every other word of the close. Without a join before it: nothing. */
  left(session: object): void;
  /**
   * The server's stop, last, after every send and close: `rooms` every room it held when the stop began, `sessions` those
   * still open, in the order they came.
   */
  stopped(rooms: Set<Room>, sessions: Iterable<object>): void;
  /** What the process's exit waits for, after the stop. */
  settled(): Promise<void>;
}
