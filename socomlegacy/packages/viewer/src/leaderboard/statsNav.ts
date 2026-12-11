/**
 * LATER 1798 stage 2c (product track, OT.R53; a browser adaptation with no original): the player and match pages' keys
 * and pad, in the board's grammar (stage 2a's `./focus.ts` maps; the pads through `./input.ts`): Up / Down move the keyboard
 * through the page's list (each item a `[data-sp-item]`, a link), Cross opens the one focused (a pad's press clicks it; a
 * key's is the browser's own activation), Circle goes back to the leaderboard, L1 / R1 step the page's tabs where it has
 * them (and Left / Right, inside the tab row). A key typed in a field is the field's; a page out of the document hears
 * nothing. The page draws nothing for it: the focus is the browser's own, its ring the system's.
 */
import { buttonOfKey, type BoardButton } from './focus';
import { bindPads, browserPads, type KeySource, type PadSource } from './input';

export interface StatsNavOptions {
  /** Circle: where back goes (the leaderboard). */
  back: () => void;
  /** L1 / R1 (and Left / Right in the tab row): the previous or next tab, where the page has tabs. */
  tab?: (step: -1 | 1) => void;
  /** Where keys are heard (the document, by default). */
  keys?: KeySource;
  /** The Gamepad API (the browser's, by default; null for none). */
  pads?: PadSource | null;
}

/** The page's items in order, the hidden ones left out. */
const itemsOf = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[data-sp-item]')].filter((e) => e.closest('[hidden]') === null);

/** Binds the page's keys and pads under `root`; returns the unbinding. */
export function bindStatsNav(root: HTMLElement, o: StatsNavOptions): () => void {
  const doc = root.ownerDocument;
  const active = (): HTMLElement | null => (doc.activeElement instanceof HTMLElement && root.contains(doc.activeElement) ? doc.activeElement : null);
  const move = (step: -1 | 1): void => {
    const items = itemsOf(root);
    if (items.length === 0) return;
    const at = active();
    const i = at === null ? -1 : items.findIndex((e) => e === at || e.contains(at));
    const next = i < 0 ? items[step === 1 ? 0 : items.length - 1]! : items[Math.min(items.length - 1, Math.max(0, i + step))]!;
    next.focus();
  };
  const inTabs = (): boolean => active()?.closest('[role="tablist"]') != null;
  const press = (b: BoardButton): void => {
    if (b === 'down') move(1);
    else if (b === 'up') move(-1);
    else if (b === 'circle') o.back();
    else if (b === 'cross') active()?.click();
    else if (b === 'l1' || b === 'r1') o.tab?.(b === 'l1' ? -1 : 1);
    else if ((b === 'left' || b === 'right') && inTabs()) o.tab?.(b === 'left' ? -1 : 1);
  };
  /** The page's buttons are heard anywhere in it, or with nothing focused. */
  const isOurs = (t: EventTarget | null): boolean => {
    const e = t as Node | null;
    if (e === null || e === doc.body || e === doc.documentElement || e === doc) return true;
    return root.contains(e);
  };
  const isField = (t: EventTarget | null): boolean => {
    const e = t as HTMLElement | null;
    return !!e && (e.tagName === 'INPUT' || e.tagName === 'SELECT' || e.tagName === 'TEXTAREA' || e.isContentEditable === true);
  };
  const keys: KeySource = o.keys ?? doc;
  const onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || !root.isConnected || isField(e.target) || !isOurs(e.target)) return;
    const b = buttonOfKey(e);
    // a key's Cross (Enter, Space) is the browser's own activation or scroll; the other buttons are not this page's
    if (b === null || b === 'cross' || b === 'square' || b === 'triangle' || b === 'l2' || b === 'r2') return;
    // Left / Right outside the tab row stay the browser's (a scoreboard scrolls sideways); no tabs, no L1 / R1
    if ((b === 'left' || b === 'right') && !inTabs()) return;
    if ((b === 'left' || b === 'right' || b === 'l1' || b === 'r1') && o.tab === undefined) return;
    e.preventDefault();
    press(b);
  };
  keys.addEventListener('keydown', onKey);
  const unkeys = (): void => keys.removeEventListener('keydown', onKey);
  const pads = o.pads === undefined ? browserPads() : o.pads;
  const unpads = pads ? bindPads(pads, (b) => { if (root.isConnected) press(b); }) : () => {};
  return () => { unkeys(); unpads(); };
}
