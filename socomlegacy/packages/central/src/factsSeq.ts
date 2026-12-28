/**
 * SA-7a (the server split; the seat's ruling 6 of 2026-10-18): the stamp central puts on every fact it sends a match
 * server -- a game token's seeds (`gameToken.ts`) and each push (`placement.ts`: `loadoutChanged`, `ignoreChanged`,
 * `seatsTold`) -- so the match server's per-seat cache keeps the newest of each (a token minted before a push, said at a
 * later hello, never undoes it). **Product track, an adaptation** (OT.R27): nothing the game does changes.
 *
 * A hybrid clock: each stamp is the larger of the last plus one and the wall clock's milliseconds times
 * `FACTS_SEQ_PER_MS` -- strictly increasing in one process, and still ahead after central restarts (a host outlives
 * central, SA.R21 (c)) as long as the wall clock has not gone back by more than the stamps it skipped. A stamp stays a
 * safe integer until the year 287 396 at 1 000 a millisecond.
 */
export const FACTS_SEQ_PER_MS = 1_000;

export class FactsClock {
  private last = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** The next stamp: newer than every one before it. */
  next(): number {
    this.last = Math.max(this.last + 1, Math.floor(this.now()) * FACTS_SEQ_PER_MS);
    return this.last;
  }
}
