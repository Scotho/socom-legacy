/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation with no original): the leaderboard's keyboard and
 * Gamepad API, read through stage 2a's pure maps (`./focus.ts` `buttonOfKey`, `buttonOfPad`). A key typed in a text field
 * or a select is the field's; Cross (Enter, Space) on a link or a button is the browser's own activation; every button,
 * the letter shortcuts and Backspace with the moving ones, is the board's only where the board's focus is (`isOurs`: the
 * seat-boards review, item 2, WCAG 2.1.4 -- never from a link or a button outside the board). The pad is polled with
 * `requestAnimationFrame` only while one is connected, each button read on its press edge; every access is guarded.
 */
import { BOARD_PADMAP, buttonOfKey, buttonOfPad, type BoardButton } from './focus';

/** Where key presses are heard (the document, by default). */
export interface KeySource {
  addEventListener(type: 'keydown', h: (e: KeyboardEvent) => void): void;
  removeEventListener(type: 'keydown', h: (e: KeyboardEvent) => void): void;
}

/** A pad as the page reads it: the W3C standard mapping's buttons. */
export interface PadLike { readonly connected: boolean; readonly buttons: readonly { readonly pressed: boolean }[] }

/** The Gamepad API as the page reads it (tests pass their own). */
export interface PadSource {
  get(): readonly (PadLike | null)[];
  raf(cb: FrameRequestCallback): number;
  caf(id: number): void;
  target: { addEventListener(type: string, h: EventListener): void; removeEventListener(type: string, h: EventListener): void };
  /** The clock, in milliseconds (`performance.now`; tests pass their own). Absent, `performance.now` or `Date.now`. */
  now?(): number;
}

/**
 * LATER 2047's last fold (product track; a BROWSER ADAPTATION with no original -- the console has no page load): how long
 * after the page's pad reader starts a pad first seen with a button down counts that button as HELD (no press until let
 * go) rather than pressed. Some browsers show a pad to a page only at its first press on it: a button held through the
 * navigation (Cross that opened the page, Circle from the launcher) shows within the first frames; a player's first
 * deliberate press comes later and acts. What it trades: a deliberate press inside the window on such a browser is lost
 * once (pressed again, it acts); a button held through a navigation slower than this acts once.
 */
export const HELD_AT_LOAD_WINDOW_MS_ADAPTATION = 1000;

const isField = (t: EventTarget | null): boolean => {
  const e = t as HTMLElement | null;
  return !!e && (e.tagName === 'INPUT' || e.tagName === 'SELECT' || e.tagName === 'TEXTAREA' || e.isContentEditable === true);
};
const activates = (t: EventTarget | null): boolean => {
  const e = t as HTMLElement | null;
  return !!e && typeof e.closest === 'function' && e.closest('a[href], button, summary') !== null;
};

/**
 * Hears keys on `source`; `isOurs(target)` says where the board's buttons are the board's, `live()` whether the page is
 * shown at all (a page out of the document hears nothing). Returns the unbinding.
 */
export function bindKeys(source: KeySource, press: (b: BoardButton) => void, isOurs: (t: EventTarget | null) => boolean, live: () => boolean = () => true): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || !live() || isField(e.target)) return;
    const b = buttonOfKey(e);
    if (b === null) return;
    if (b === 'cross' && activates(e.target)) return;
    if (!isOurs(e.target)) return;
    e.preventDefault();
    // LATER 2047's last fold: a held key's repeat is no Cross or Circle (a key held through the launcher's navigation opens
    // no card and does not bounce back); the moving buttons keep repeating, a held arrow scrolls.
    if (e.repeat === true && (b === 'cross' || b === 'circle')) return;
    press(b);
  };
  source.addEventListener('keydown', onKey);
  return () => source.removeEventListener('keydown', onKey);
}

/** The browser's Gamepad API, or null where it has none (no `navigator.getGamepads`). */
export function browserPads(): PadSource | null {
  try {
    if (typeof window === 'undefined' || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    if (typeof window.requestAnimationFrame !== 'function') return null;
    return {
      get: () => navigator.getGamepads() as readonly (PadLike | null)[],
      now: () => performance.now(),
      raf: (cb) => window.requestAnimationFrame(cb),
      caf: (id) => window.cancelAnimationFrame(id),
      target: window,
    };
  } catch {
    return null;
  }
}

/**
 * Polls `source`'s pads while one is connected and presses each mapped button on its edge. Returns the stop. The
 * leaderboard's and the match and player pages' (`./statsNav`) one pad reader: a pad first seen within
 * `HELD_AT_LOAD_WINDOW_MS_ADAPTATION` of this call has its buttons then down held; one first seen later presses them.
 */
export function bindPads(source: PadSource, press: (b: BoardButton) => void): () => void {
  const now = (): number => {
    try {
      if (source.now) return source.now();
      return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    } catch { return 0; }   // an unread clock: every pad is the load's (held), as before this fold
  };
  const t0 = now();
  /** Whether a pad first seen now is one the page loaded with (its buttons down held), not a first press. */
  const atLoad = (): boolean => now() - t0 < HELD_AT_LOAD_WINDOW_MS_ADAPTATION;
  let frame: number | null = null;
  let stopped = false;
  const held = new Map<number, Set<number>>();
  const indices = Object.keys(BOARD_PADMAP).map(Number);
  const pads = (): (PadLike | null)[] => {
    try { return [...(source.get() ?? [])]; } catch { return []; }
  };
  const tick = (): void => {
    frame = null;
    if (stopped) return;
    let any = false;
    pads().forEach((pad, i) => {
      if (!pad || pad.connected !== true) { held.delete(i); return; }
      any = true;
      // A pad first seen by this frame (a second one connected while the poll runs): inside the load window its buttons down
      // now are held too; after it, they are a fresh press.
      const first = !held.has(i) && atLoad();
      const was = held.get(i) ?? new Set<number>();
      const now = new Set<number>();
      for (const idx of indices) {
        let down = false;
        try { down = pad.buttons?.[idx]?.pressed === true; } catch { down = false; }
        if (!down) continue;
        now.add(idx);
        const b = first || was.has(idx) ? null : buttonOfPad(idx);
        if (b !== null) { try { press(b); } catch { /* a press that throws leaves the loop running */ } }
      }
      held.set(i, now);
    });
    if (any && !stopped) frame = source.raf(tick);
  };
  // LATER 2047's fold (R554): a pad's buttons already down when the poll starts -- the page's load, a pad's connect inside
  // the load window (a browser that shows a pad only at its first press) -- are held, not pressed: a Cross held through
  // the launcher's navigation opens no card, a Circle held from it does not bounce back. Its last fold: a pad first seen
  // after the window is not primed -- its first frame (`tick`'s `first`, false then) presses what is down.
  const prime = (): void => {
    if (!atLoad()) return;
    pads().forEach((pad, i) => {
      if (!pad || pad.connected !== true || held.has(i)) return;
      const down = new Set<number>();
      for (const idx of indices) {
        try { if (pad.buttons?.[idx]?.pressed === true) down.add(idx); } catch { /* unread: not down */ }
      }
      held.set(i, down);
    });
  };
  const start = (): void => {
    if (stopped || frame !== null || !pads().some((p) => p?.connected === true)) return;
    prime();
    frame = source.raf(tick);
  };
  const onConnect: EventListener = () => start();
  const onDisconnect: EventListener = () => { /* the loop sees no pad on its next frame and stops */ };
  try {
    source.target.addEventListener('gamepadconnected', onConnect);
    source.target.addEventListener('gamepaddisconnected', onDisconnect);
  } catch { /* no events: no pad */ }
  start();
  return () => {
    stopped = true;
    if (frame !== null) { try { source.caf(frame); } catch { /* gone */ } }
    frame = null;
    try {
      source.target.removeEventListener('gamepadconnected', onConnect);
      source.target.removeEventListener('gamepaddisconnected', onDisconnect);
    } catch { /* gone */ }
  };
}
