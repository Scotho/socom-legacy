import { MESSAGE_LINES, ROUND_START, messageAlpha, objectivePosts, type BannerLine, type BannerMessage, type RoundInfo } from './hudLayout';

/** Browser adaptation from the HUD interaction study. Private to this match, never persisted or sent. */
const HISTORY_ROWS = 128;
const RECALL_HOLD_SECONDS = 3;
interface Row { line: BannerLine; at: number; id: number }

/** The already filtered, already wrapped lines. The original live queue keeps running independently. */
export class HudHistory {
  private rows: Row[] = [];
  private pending: { lines: BannerLine[]; at: number }[] = [];
  private prefix = 0;
  private serial = 0;
  private recalled = 0;
  private back = 0;
  private capacity = MESSAGE_LINES;
  private from = 0;
  private openedAt = 0;
  private closedAt = -Infinity;
  private reading = false;
  /** Increments on each opening, even if send and reopen land within the same poll. */
  session = 0;
  get open(): boolean { return this.reading; }
  // Match-specific boundaries. Check before drawing and before accepting the first post under new settings.
  checkPrivacy?: (settings: boolean) => void;

  clear(close = true): void {
    this.rows.length = this.back = this.prefix = 0;
    if (close) this.pending.length = 0;
    this.closedAt = -Infinity;
    if (close) this.reading = false;
  }

  startRound(round: RoundInfo, now: number): void {
    this.clear();
    // The round's banner and objectives precede ordinary posts in HudState.step. Admit each only once it appears.
    this.pending = [
      ...ROUND_START.messages.map(m => ({ at: m.at, lines: m.lines(round) })),
      ...objectivePosts(round.objective),
    ].map(m => ({ at: now + m.at, lines: m.lines }));
  }

  add(lines: BannerLine[], at: number, scheduled = false): void {
    for (const line of lines) {
      const row = { line, at, id: ++this.serial };
      if (scheduled) this.rows.splice(this.prefix++, 0, row);
      else {
        this.rows.push(row);
        if (this.back) this.back++;
      }
      if (this.rows.length > HISTORY_ROWS) {
        this.rows.shift();
        if (this.prefix) this.prefix--;
      }
    }
    this.scroll(0);
  }

  setOpen(open: boolean, now: number, banner: readonly BannerMessage[]): void {
    if (open === this.reading) return;
    this.reading = open;
    this.back = 0;
    if (open) {
      this.session++;
      this.from = banner.reduce((a, m) => Math.max(a, m.alpha), 0);
      this.openedAt = now;
    } else {
      this.closedAt = now;
      this.recalled = this.serial;
    }
  }

  /** Positive for older rows. At zero, arrivals follow the live bottom again. */
  scroll(delta: number): void {
    if (this.reading) this.back = Math.max(0, Math.min(this.rows.length - this.capacity, this.back + delta));
  }

  /** Null leaves the normal path (including whole-message clipping) untouched. */
  view(now: number, reserved: number): BannerMessage[] | null {
    while (this.pending.length && this.pending[0]!.at <= now) {
      const m = this.pending.shift()!;
      if (messageAlpha(now - m.at) !== null) this.add(m.lines, m.at, true);
    }
    const alpha = this.reading ? Math.min(1, this.from + (now - this.openedAt) / ROUND_START.fadeIn)
      : messageAlpha(Math.max(ROUND_START.fadeIn, now - this.closedAt), RECALL_HOLD_SECONDS);
    if (alpha === null) return null;
    this.capacity = Math.max(0, MESSAGE_LINES - reserved);
    this.scroll(0);
    const end = this.rows.length - this.back;
    const out: BannerMessage[] = [];
    for (let i = Math.max(0, end - this.capacity); i < end; i++) {
      const row = this.rows[i]!;
      // A normal post arriving during dismissal gets just its own lifetime, even on the very same clock tick.
      const recalled = this.reading || row.id <= this.recalled ? alpha : 0;
      out.push({ lines: [row.line], alpha: Math.max(recalled, messageAlpha(now - row.at) ?? 0) });
    }
    // A zero-line message paints only the existing panel, without introducing an artificial text row.
    if (!out.length || (!this.reading && out.every(m => m.alpha < alpha))) out.push({ lines: [], alpha });
    return out;
  }
}
