// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { OSK_HOLD_MS_ADAPTATION } from '../../src/console/input';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { mountShell } from './shell';

/**
 * LATER 284 (iii) (product track: a browser adaptation, the launcher's layout, nothing of the game). On a touch phone the
 * launcher's keyboard (`.cx-osk`) is hidden unless a pad is in use (`src/console/console.css`), and the input mode turns
 * `pointer` at the press (`src/console/input.ts`'s capture `pointerdown`, LR.R19, kept). Hiding the keyboard AT the press
 * reflowed the dialog under the finger: the tap's click, hit-tested at the release, landed on the persona tile above the
 * field box (box osk284-2940b9060: "Add new" checked and focused, the password never focused). So a press that turns the
 * mode from pad to pointer holds the keyboard's hiding (`<html data-osk-hold>`) until that press's click has landed, a
 * cancel ends the press, or -- no click coming -- `OSK_HOLD_MS_ADAPTATION` after its release.
 */
let page: ConsolePage | null = null;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; vi.useRealTimers(); });

const root = (): HTMLElement => document.documentElement;
const held = (): boolean => root().hasAttribute('data-osk-hold');
function padMode(): void {
  page = bootConsole(document, window, sampleAdapters(), { keymap: true });
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
  expect(root().dataset.input).toBe('pad');
}

describe('LATER 284 (iii): the keyboard\'s hiding waits for the press that turns the mode pointer to land', () => {
  it('a press after the pad: the mode is pointer at once, the hiding held until its click, then released', () => {
    padMode();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(root().dataset.input).toBe('pointer');
    expect(held()).toBe(true);
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(held()).toBe(true);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    vi.advanceTimersByTime(0);
    expect(held()).toBe(false);
    expect(root().dataset.input).toBe('pointer');
  });

  it('a press while already pointer holds nothing', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: true });
    expect(root().dataset.input).toBe('pointer');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(held()).toBe(false);
  });

  it('a cancelled press (a scroll) releases the hold at once', () => {
    padMode();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(held()).toBe(true);
    document.body.dispatchEvent(new Event('pointercancel', { bubbles: true }));
    expect(held()).toBe(false);
  });

  it('a release with no click after it releases the hold after the bound', () => {
    padMode();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    vi.advanceTimersByTime(OSK_HOLD_MS_ADAPTATION - 1);
    expect(held()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(held()).toBe(false);
  });

  it('a render between the press and the click keeps the hold (the draw writes data-input only)', () => {
    padMode();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    page!.render();
    expect(held()).toBe(true);
  });

  // Codex cx-284delta (FAIL high): a second press while the first release's no-click timer is pending must cancel it --
  // otherwise the FIRST release's timer drops the hold DURING the second press and the dialog reflows under the finger.
  it("a second press within the first release's bound keeps the hold while it is down, then its own bound releases it", () => {
    padMode();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    vi.advanceTimersByTime(550);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    vi.advanceTimersByTime(OSK_HOLD_MS_ADAPTATION + 100);
    expect(held()).toBe(true);
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    vi.advanceTimersByTime(OSK_HOLD_MS_ADAPTATION - 1);
    expect(held()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(held()).toBe(false);
  });

  it("a second press within the first release's bound that clicks: held while down, released 0 ms after its click", () => {
    padMode();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    vi.advanceTimersByTime(550);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    vi.advanceTimersByTime(OSK_HOLD_MS_ADAPTATION + 100);
    expect(held()).toBe(true);
    document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(held()).toBe(true);
    vi.advanceTimersByTime(0);
    expect(held()).toBe(false);
  });

  it('dispose drops the hold', () => {
    padMode();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    page!.dispose(); page = null;
    expect(held()).toBe(false);
  });
});
