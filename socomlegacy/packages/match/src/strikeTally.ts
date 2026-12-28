/**
 * NET-4005 (closes 4005 'rate' with no line saying which
 * frames struck): the rate close's instrument. A playtest instrument and a labelled adaptation (product track, no
 * original): it counts, it never changes a limit, a close or a frame's handling.
 *
 * Each session keeps a `StrikeTally`: its strikes by cause (`server.ts` `strike`) and its frames by kind, over the
 * session's life and over the rate window (`resetRates`, once a second) -- the current window and the last whole one.
 * At a 4005 the server logs the summary as one `rate close` line, so a close says which frames ran past the rate and at
 * what rate they came. The keys:
 * - a frame: `binary:commands`, `binary:voice`, `binary:other` (by its first byte, `Frame`); `text:<type>` (the event's
 *   `type`, `textFrameType`, `text:other` for anything else);
 * - a strike: a frame past the rate under its frame's key (`binary:*` or `text:*`); `json` (not JSON, or not an event);
 *   `hello` (a second hello); `threw` (the frame made the room throw); `room:commands` or `room:voice` (a frame the room
 *   answered false: a command number too far ahead, a voice frame past its bound).
 * A page names the types; a modified one could name any, so a tally holds at most `KEYS` keys, the rest `other`.
 */
export class StrikeTally {
  /** The most keys one map holds before a new key is counted as `other` (the page's own types are about thirty). */
  static readonly KEYS = 48;
  private readonly strikes = new Map<string, number>();
  private readonly frames = new Map<string, number>();
  private window = new Map<string, number>();
  private lastWindow = new Map<string, number>();

  /** One frame of `kind` read. */
  frame(kind: string): void {
    add(this.frames, kind);
    add(this.window, kind);
  }

  /** One strike for `cause`. */
  strike(cause: string): void {
    add(this.strikes, cause);
  }

  /** The rate's window rolled (`resetRates`): the window just ended kept as the last. */
  roll(): void {
    this.lastWindow = this.window;
    this.window = new Map();
  }

  summary(): { strikes: Record<string, number>; frames: Record<string, number>; window: Record<string, number>; lastWindow: Record<string, number> } {
    return {
      strikes: Object.fromEntries(this.strikes), frames: Object.fromEntries(this.frames),
      window: Object.fromEntries(this.window), lastWindow: Object.fromEntries(this.lastWindow),
    };
  }
}

function add(map: Map<string, number>, key: string): void {
  const k = map.has(key) || map.size < StrikeTally.KEYS ? key : 'other';
  map.set(k, (map.get(k) ?? 0) + 1);
}

/**
 * The event type a text frame names, read off its head without parsing it (a frame past the rate is never parsed): the
 * page's `JSON.stringify` writes `type` first. Anything else -- not that head, a type that is not a short word -- is
 * `other`.
 */
export function textFrameType(raw: string): string {
  return /^\{"type":"([A-Za-z]{1,24})"/.exec(raw.slice(0, 40))?.[1] ?? 'other';
}

/**
 * The strike causes `/metrics` counts (`s2u_strike_total{cause}`), every server's: a fixed set, so no client names a
 * label. `binary_rate` and `text_rate` are frames past `server.ts`'s `RATE`; `room_refused` a frame the room answered
 * false; the rest as `StrikeTally`'s keys.
 */
export const STRIKE_CAUSES = ['binary_rate', 'text_rate', 'json', 'hello', 'threw', 'room_refused'] as const;
export type StrikeCause = typeof STRIKE_CAUSES[number];

