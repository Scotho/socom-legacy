/**
 * C-2 (the mega release's level-3 review; product track, OT.R53 -- a service adaptation: the original has no web cards,
 * and nothing here changes what the game does): one budget for every card PNG central draws that it does not hold yet.
 *
 * resvg-wasm rendered on central's only thread -- the thread that also serves the lobby, the logins and the hosts'
 * control links -- so an uncached card was a stall of every other answer for one render's time (CRT, 2026-11-11: it
 * now renders on a worker thread, `lobbyPreview.ts`, and on this thread only as the fallback; the budget stays, as the
 * share of the box's CPU the cards may take and that fallback's bound). The public card routes
 * (`statsApiHttp.ts`: the post-match card, the private lobby card, the today card; `lobbyLinkHttp.ts`: the lobby
 * previews, the players card, the ladder's TOP 10) share one budget of render time, as well as their per-address limits. So:
 *
 * - `RenderBudget`: a budget of render TIME shared by the whole process (`sharedRenderBudget`): one uncached render at a
 *   time, admitted while the balance of render milliseconds is not negative and charged its measured time when it ends;
 *   otherwise the route answers 503 with `Retry-After` (`retryAfterS`, whole seconds, at least 1). A held PNG costs nothing.
 * - `SingleFlight`: concurrent asks for one uncached key share one render (admitted once, for the first asker); the pending
 *   promise is let go when it settles, so a failed render is not kept and the next ask draws again.
 * - `budgetedRender`: the two together over a route's own PNG map.
 */

/**
 * C-2: an adaptation -- the share of central's CPU uncached card renders may take (CRT: on the render worker's thread; on
 * central's own only as the fallback), as render milliseconds a second
 * of wall clock (200: a fifth). The evidence (a development machine, Node 24.13.1, 2026-11-10;
 * central's own is slower): one post-match card at 1200 wide renders in ~0.06-0.12 s without a still
 * and 0.34-0.43 s with the real map still (MP72, a 569 KB PNG) -- so a count of renders a second cannot bound the stall,
 * their time can.
 */
export const CARD_RENDER_MS_PER_S_ADAPTATION = 200;
/** C-2: an adaptation -- the render milliseconds that may run back to back from rest before the rate applies (one second's worth of stall at most). */
export const CARD_RENDER_BURST_MS_ADAPTATION = 1000;
/** C-2: an adaptation -- past the budget an uncached card is 503 with `Retry-After`, and a held one is still served. */
export const CARD_RENDER_BUSY_ADAPTATION = 'an uncached card past the process-wide render-time budget, or while another uncached render runs, is 503 with Retry-After (whole seconds, at least 1); a held card is always served' as const;

export interface RenderBudgetOptions {
  /** Render milliseconds earned a second of wall clock; absent, `CARD_RENDER_MS_PER_S_ADAPTATION`. */
  msPerS?: number;
  /** The most render milliseconds held, and the balance at the start; absent, `CARD_RENDER_BURST_MS_ADAPTATION`. */
  burstMs?: number;
  /** The clock in ms (tests); absent, `performance.now` (monotonic). */
  now?: () => number;
}

/** What a card route asks of a budget (a handler's `renderBudget` option; tests hand their own). */
export interface CardRenderBudget {
  /** Whether an uncached render may start now; true admits ONE render, which must be ended by `done`. */
  take(): boolean;
  /** Whole seconds until a render may start, at least 1 (a `Retry-After` value). */
  retryAfterS(): number;
  /** The admitted render has ended: its wall-clock time is charged (a stub budget may leave this out). */
  done?(): void;
}

/**
 * A budget of render TIME: a balance of milliseconds, `burstMs` at the start, earning `msPerS` a second up to
 * `burstMs`; one uncached render at a time (one render thread, CRT's worker -- or central's own as the fallback: two at once
 * only queue); a render may start while
 * the balance is not negative, and its measured wall-clock time is taken from the balance when it ends (`done`).
 */
export class RenderBudget implements CardRenderBudget {
  private readonly rate: number;
  private readonly burst: number;
  private readonly now: () => number;
  private balance: number;
  private last: number;
  private startedAt: number | null = null;

  constructor(o: RenderBudgetOptions = {}) {
    this.rate = o.msPerS ?? CARD_RENDER_MS_PER_S_ADAPTATION;
    this.burst = o.burstMs ?? CARD_RENDER_BURST_MS_ADAPTATION;
    this.now = o.now ?? (() => performance.now());
    this.balance = this.burst;
    this.last = this.now();
  }

  private refill(): void {
    const t = this.now();
    if (t > this.last) this.balance = Math.min(this.burst, this.balance + ((t - this.last) / 1000) * this.rate);
    this.last = Math.max(this.last, t);
  }

  /** Admits one render when none runs and the balance is not negative; false (nothing changed) otherwise. */
  take(): boolean {
    this.refill();
    if (this.startedAt !== null || this.balance < 0) return false;
    this.startedAt = this.now();
    return true;
  }

  /** The admitted render ended: its time since `take` is charged; with none running, nothing happens. */
  done(): void {
    if (this.startedAt === null) return;
    const spent = Math.max(0, this.now() - this.startedAt);
    this.startedAt = null;
    this.refill();
    this.balance -= spent;
  }

  /** Whether a render is running (tests). */
  get busy(): boolean {
    return this.startedAt !== null;
  }

  /** The balance in ms now (tests). */
  available(): number {
    this.refill();
    return this.balance;
  }

  /** Whole seconds until a render may start, at least 1: 1 while one runs (renders take well under a second). */
  retryAfterS(): number {
    this.refill();
    if (this.startedAt !== null || this.balance >= 0 || this.rate <= 0) return 1;
    return Math.max(1, Math.ceil(-this.balance / this.rate));
  }
}

let shared: RenderBudget | null = null;

/** The process's one budget, made on first use: every card route takes from it unless its handler is given another. */
export function sharedRenderBudget(): RenderBudget {
  return shared ??= new RenderBudget();
}

/**
 * Replaces the process's budget (tests; null: a fresh default on next use), returning the one it held. A test file that
 * draws many cards installs a generous budget and restores the previous one after (vitest's `isolate: false` keeps this
 * module across files in a worker).
 */
export function setSharedRenderBudget(b: RenderBudget | null): RenderBudget | null {
  const prev = shared;
  shared = b;
  return prev;
}

/** One pending promise per key; let go when it settles, so a rejection is never kept. */
export class SingleFlight<T> {
  private readonly pending = new Map<string, Promise<T>>();

  has(key: string): boolean {
    return this.pending.has(key);
  }

  /** The pending work for `key`, or `work()` started and kept until it settles. */
  run(key: string, work: () => Promise<T>): Promise<T> {
    const hit = this.pending.get(key);
    if (hit) return hit;
    const started = (async (): Promise<T> => work())();
    const kept: Promise<T> = started.finally(() => {
      if (this.pending.get(key) === kept) this.pending.delete(key);
    });
    this.pending.set(key, kept);
    return kept;
  }

  /** The keys pending (tests). */
  get size(): number {
    return this.pending.size;
  }
}

/**
 * CRT: an adaptation -- one info line for each uncached render a card route draws, `{ msg: 'card render', kind, ms }`
 * (`failed: true` when resvg refused it): the render's wall time, now on its worker thread (`lobbyPreview.ts`), so the
 * box's journal shows each render beside central's own `loopLagMs` (b0's audit had neither per-render time nor misses).
 * A held card and a render shared with a pending flight log nothing.
 */
export const CARD_RENDER_LINE_ADAPTATION = 'one info line { msg: card render, kind, ms } for each uncached render; none for a held card or a shared flight' as const;

/** A drawn card, or `busy`: the seconds a 503's `Retry-After` names. */
export type BudgetedPng = { png: Buffer; busy?: undefined } | { busy: number; png?: undefined };

/**
 * A card PNG by its key: the held one (`cached`), free; else the render already pending for the key, free; else, with a
 * render admitted by `budget`, a new one, kept (`keep`) when it lands and its time charged (`done`); else `busy`.
 */
export async function budgetedRender(key: string, o: {
  cached: Buffer | undefined;
  flights: SingleFlight<Buffer>;
  budget: CardRenderBudget;
  render: () => Promise<Buffer>;
  keep: (png: Buffer) => void;
  /** CRT: the card's kind for the render line (`lobby`, `players`, `ladder`, `today`, `match`, ...). */
  kind?: string;
  /** CRT: the route's logger: one line for each render this call draws (`CARD_RENDER_LINE_ADAPTATION`). */
  log?: (entry: { level: string; msg: string; kind: string; ms: number; failed?: true }) => void;
}): Promise<BudgetedPng> {
  if (o.cached) return { png: o.cached };
  if (o.flights.has(key)) return { png: await o.flights.run(key, o.render) };
  if (!o.budget.take()) return { busy: o.budget.retryAfterS() };
  return {
    png: await o.flights.run(key, async () => {
      const started = performance.now();
      const line = (failed: boolean): void => {
        o.log?.({ level: 'info', msg: 'card render', kind: o.kind ?? 'card', ms: Math.round(performance.now() - started), ...(failed ? { failed: true as const } : {}) });
      };
      try {
        const png = await o.render();
        line(false);
        o.keep(png);
        return png;
      } catch (e) {
        line(true);
        throw e;
      } finally {
        o.budget.done?.();                    // the render's time charged, failed or not; the next may start
      }
    }),
  };
}

/** The 503 body past the budget (JSON). */
export function busyBody(retryAfterS: number): string {
  return JSON.stringify({ error: 'busy', retryAfter: retryAfterS });
}
