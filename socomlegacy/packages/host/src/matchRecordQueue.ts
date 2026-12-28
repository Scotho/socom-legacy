import type { MatchRecordPart } from '../../match/src/stats/matchRecord';

/**
 * HS-234 (the match stats plan, `docs/plans/2026-11-07-match-stats-tracking.md`, MS.R7 amended by OT.R268; product track,
 * an adaptation: the original keeps no match history): the match records' parts the host keeps in memory while central is
 * unreachable, and the ones it sent just before a drop. `HostLink` (`link.ts`) says when; this holds what and how much.
 *
 * - Handed over while the link is not live, a part waits here; after a welcome that takes the records the parts leave in
 *   the order they came (a match's open, its rounds, its close), a slice at a time. One that comes meanwhile goes behind.
 * - A part handed to a socket that then drops may never have arrived: those of the last
 *   `MATCH_RECORD_RESEND_MS_ADAPTATION` before the drop go back to the queue's head. Central answers a part it has
 *   `seen` and writes nothing (`central/src/stats/matchRecords.ts` `open`, `round`, `close`).
 * - In memory alone: a host that stops or crashes before it reconnects loses what waits, as every part was lost before.
 *   With nobody on its door the supervisor itself stops after a while without central (`supervisor.ts` `lostCheck`): while
 *   records wait, 10 minutes after the drop (`HOST_LINK_LOST_RECORDS_HOLD_MS_ADAPTATION`), not 2.
 */

/**
 * The most that waits, in parts and in bytes. Measured on built parts of a 16-player match: an open 1.5 KB, a close
 * 5.3 KB, a round 10 to 27 KB (164 KB with every event the record's caps allow). A full host is 8 games
 * (`HOST_CAP_DEFAULT_ADAPTATION`): at a round every 3 minutes, 2.7 rounds and about 71 KB a minute, 32 MiB is over 7
 * hours; at the worst, a largest round from every game every minute, 25 minutes. 2 048 parts are over 10 hours at the
 * first pace and 3 at the second: that bound is the one on the queue's own handling, and its drain (128 s) is short.
 * These are the queue's size, not how long it is kept: that long only while a player is on the door, else 10 minutes
 * (above).
 * 32 MiB is an eighth of the 256 MB the supervisor is given beside its games (`main.ts`
 * `HOST_SUPERVISOR_MEMORY_MB_ADAPTATION`).
 */
export const MATCH_RECORD_QUEUE_PARTS_MAX_ADAPTATION = 2_048;
export const MATCH_RECORD_QUEUE_BYTES_MAX_ADAPTATION = 32 * 1_048_576;

/**
 * A slice, and the wait between two: a quarter of what central's budget for this link refills in that second with no
 * game on it (`central/src/controlLink.ts` `linkBudget`: 64 frames and 2 MiB, more with each game), so the queue never
 * empties the bucket, whatever the welcome before it spent: the reports, the results and the inventory keep the rest.
 * Two of the largest parts (under 256 KiB each) fit a slice. A full queue leaves within 128 s.
 */
export const MATCH_RECORD_SLICE_PARTS_ADAPTATION = 16;
export const MATCH_RECORD_SLICE_BYTES_ADAPTATION = 512 * 1_024;
export const MATCH_RECORD_SLICE_MS_ADAPTATION = 1_000;

/**
 * The parts sent again after a drop: those sent within 30 s of it -- twice the 15 s in which a path that died without a
 * close is found (`link.ts` `HOST_PING_MS_ADAPTATION` and `HOST_PONG_DEADLINE_MS_ADAPTATION`) -- and at most the newest
 * 256 and the newest 8 MiB, each the slices of 16 s. Held beside the queue's own bytes: 40 MiB in all at most.
 */
export const MATCH_RECORD_RESEND_MS_ADAPTATION = 30_000;
export const MATCH_RECORD_RESEND_PARTS_ADAPTATION = 256;
export const MATCH_RECORD_RESEND_BYTES_MAX_ADAPTATION = 8 * 1_048_576;

/** A part as it leaves: its kind and its whole message. */
interface Kept { part: MatchRecordPart['part']; text: string; bytes: number }

export class MatchRecordQueue {
  private waiting: Kept[] = [];
  private bytes = 0;
  private sent: (Kept & { at: number })[] = [];
  private sentBytes = 0;
  /** The parts this outage's bound has cost, until the queue is empty again. */
  private dropped = 0;

  constructor(private readonly now: () => number, private readonly log: (line: Record<string, unknown>) => void) {}

  /** The parts waiting. */
  get size(): number { return this.waiting.length; }

  /** The queue as a log line says it. */
  get told(): { count: number; bytes: number; dropped: number } { return { count: this.waiting.length, bytes: this.bytes, dropped: this.dropped }; }

  /** A part that waits, behind the others. */
  push(part: MatchRecordPart['part'], text: string): void {
    const k: Kept = { part, text, bytes: Buffer.byteLength(text, 'utf8') };
    this.waiting.push(k);
    this.bytes += k.bytes;
    this.bound();
  }

  /** A part handed to the socket at once. */
  handed(part: MatchRecordPart['part'], text: string): void {
    this.remember({ part, text, bytes: Buffer.byteLength(text, 'utf8') });
  }

  /** The next slice's messages, taken off the queue (at least one while any waits). */
  slice(): string[] {
    let n = 0, bytes = 0;
    while (n < this.waiting.length && n < MATCH_RECORD_SLICE_PARTS_ADAPTATION
      && (n === 0 || bytes + this.waiting[n]!.bytes <= MATCH_RECORD_SLICE_BYTES_ADAPTATION)) bytes += this.waiting[n++]!.bytes;
    const out = this.waiting.splice(0, n);
    this.bytes -= bytes;
    if (this.waiting.length === 0) this.dropped = 0;
    for (const k of out) this.remember(k);
    return out.map((k) => k.text);
  }

  /** The link closed: what was sent just before goes back to the head, unless `again` is false (central refused a message). */
  closed(again: boolean): void {
    const from = this.now() - MATCH_RECORD_RESEND_MS_ADAPTATION;
    const back = again ? this.sent.filter((k) => k.at >= from) : [];
    this.sent = [];
    this.sentBytes = 0;
    this.waiting.unshift(...back);
    for (const k of back) this.bytes += k.bytes;
    this.bound();
  }

  /** Everything let go. */
  clear(): void {
    this.waiting = [];
    this.sent = [];
    this.sentBytes = 0;
    this.bytes = 0;
    this.dropped = 0;
  }

  private remember(k: Kept): void {
    this.sent.push({ ...k, at: this.now() });
    this.sentBytes += k.bytes;
    while (this.sent.length > MATCH_RECORD_RESEND_PARTS_ADAPTATION || this.sentBytes > MATCH_RECORD_RESEND_BYTES_MAX_ADAPTATION) this.sentBytes -= this.sent.shift()!.bytes;
  }

  /**
   * The queue held inside its bounds. Past one the oldest `round` goes first, and only with none left the oldest of
   * any kind: a match without its close never ends in central and one without its open is not in the history list, while
   * one short of a round is listed with its totals (the close's own) and that round missing -- from its rounds, its events
   * and a board's win or loss read from the rounds' winners. One warning an outage.
   */
  private bound(): void {
    while (this.waiting.length > MATCH_RECORD_QUEUE_PARTS_MAX_ADAPTATION || this.bytes > MATCH_RECORD_QUEUE_BYTES_MAX_ADAPTATION) {
      const [gone] = this.waiting.splice(Math.max(0, this.waiting.findIndex((k) => k.part === 'round')), 1);
      this.bytes -= gone!.bytes;
      this.dropped++;
      if (this.dropped === 1) {
        this.log({ level: 'warn', msg: 'match records past what the host keeps while central is unreachable: the oldest rounds dropped', count: this.waiting.length, bytes: this.bytes });
      }
    }
  }
}
