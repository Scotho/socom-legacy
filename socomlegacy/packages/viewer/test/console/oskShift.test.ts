// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { mountShell } from './shell';

/**
 * OSK-SHIFT (a browser adaptation, the owner 2026-12-14: "when held it should uppercase letters"): the launcher's
 * on-screen keyboard shows what a key types. Its SHIFT key is lit while it is on (`is-on`), and holding the physical
 * Shift key shows the letters as capitals -- and types them from the on-screen keys -- until it is let go, so a player
 * on a keyboard sees that Shift works there. Nothing of the game.
 */
/** The touch layout editor is a dialog over an iframe jsdom does not run: stubbed, its close captured (as `unsavedMarks.test.ts`). */
const editor = vi.hoisted(() => ({ closed: null as (() => void) | null }));
vi.mock('../../src/mobileLayoutEditor', () => ({
  openMobileLayoutEditor: (_doc: Document, closed: () => void) => { editor.closed = closed; return { dispose() {} }; },
}));

let page: ConsolePage | null = null;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; editor.closed = null; vi.useRealTimers(); });

/** A release build's page (no keymap), signed out, the sign-in dialog open in pad mode. */
function openSignIn(): ConsolePage {
  const p = bootConsole(document, window, sampleAdapters(), { keymap: false });
  p.ctl.flipState(1);
  p.ctl.padPress('triangle');
  return p;
}
const letters = (): string => Array.from(document.querySelectorAll('.cx-osk__row:not(.is-wide) .cx-osk__key'))
  .map((k) => k.textContent ?? '').filter((t) => /^[a-z]$/i.test(t)).join('');
const shiftKey = (): HTMLElement => document.querySelector('.cx-osk__row.is-wide .cx-osk__key') as HTMLElement;
const key = (type: 'keydown' | 'keyup', init: KeyboardEventInit): void => { window.dispatchEvent(new KeyboardEvent(type, { bubbles: true, ...init })); };

/**
 * The review's later item 2 (#1111): the `is-on` class was already drawn before the PR (`render/keyboard.ts`); what lights
 * SHIFT is the console's fill for it (`src/console/console.css`). jsdom draws no style, so this reads the console's own
 * stylesheet and keeps the selectors of each rule that fills (`background`) an `is-on` on-screen key: the SHIFT key drawn
 * on matches one of them, and drawn off matches none. Without the fill the lit test is red. Whether the fill shows in a
 * browser is a rendered run's (not made here).
 */
const CONSOLE_CSS = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/console/console.css'), 'utf-8');
const SHIFT_FILLS: readonly string[] = Array.from(CONSOLE_CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
  .filter(([, , body]) => /(^|;)\s*background(-color)?\s*:/.test(body!))
  .flatMap(([, sel]) => sel!.split(',').map((s) => s.trim()))
  .filter((s) => s.includes('.cx-osk__key') && s.includes('.is-on'));
const filled = (el: Element): boolean => SHIFT_FILLS.some((s) => el.matches(s));

describe('the on-screen keyboard shows what SHIFT does', () => {
  it('SHIFT is lit while it is on, and not while it is off', () => {
    page = openSignIn();
    expect(shiftKey().classList.contains('is-on')).toBe(false);
    expect(filled(shiftKey())).toBe(false);
    page.ctl.padPress('l2');
    expect(shiftKey().classList.contains('is-on')).toBe(true);
    expect(filled(shiftKey()), `a console.css fill for the lit SHIFT (rules read: ${SHIFT_FILLS.join(' | ') || 'none'})`).toBe(true);
    expect(letters()).toBe('QWERTYUIOPASDFGHJKLZXCVBNM');
    page.ctl.padPress('l2');
    expect(shiftKey().classList.contains('is-on')).toBe(false);
    expect(filled(shiftKey())).toBe(false);
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
  });

  it('holding the physical Shift key shows the letters as capitals until it is let go', () => {
    page = openSignIn();
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
    key('keydown', { key: 'Shift', shiftKey: true });
    expect(letters()).toBe('QWERTYUIOPASDFGHJKLZXCVBNM');
    expect(shiftKey().classList.contains('is-on')).toBe(true);
    key('keyup', { key: 'Shift' });
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
    expect(shiftKey().classList.contains('is-on')).toBe(false);
  });

  it('an on-screen letter pressed while the physical Shift is held types a capital', () => {
    page = openSignIn();
    key('keydown', { key: 'Shift', shiftKey: true });
    page.ctl.siKey(1, 0);                                                  // q
    key('keyup', { key: 'Shift' });
    page.ctl.siKey(1, 1);                                                  // w
    expect(page.ctl.S.si.text).toBe('Qw');
  });

  it('with both Shift keys held, letting one go keeps the capitals; letting the last go ends them', () => {
    page = openSignIn();
    key('keydown', { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    key('keydown', { key: 'Shift', code: 'ShiftRight', shiftKey: true });
    key('keyup', { key: 'Shift', code: 'ShiftLeft', shiftKey: true });    // the right one still down
    expect(letters()).toBe('QWERTYUIOPASDFGHJKLZXCVBNM');
    key('keyup', { key: 'Shift', code: 'ShiftRight' });
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
  });

  it('the window losing focus lets the held Shift go (its keyup never comes)', () => {
    page = openSignIn();
    key('keydown', { key: 'Shift', shiftKey: true });
    expect(letters()).toBe('QWERTYUIOPASDFGHJKLZXCVBNM');
    window.dispatchEvent(new Event('blur'));
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
  });
});

/**
 * The review's later item 1 (#1111): the console closes its input (`attachInput`'s detach) while the donations dialog,
 * the touch layout editor or a launched page holds the screen (`app.ts`), so a Shift let go meanwhile is never heard.
 * The review's scenario: hold Shift, open one of them, let Shift go inside it, close it, open the sign-in: the keys must
 * not stay capitals with nothing to let them go. The editor and the launch's suspend are driven here; the donations
 * dialog closes the input through the same detach.
 */
describe('closing the input lets the held Shift go', () => {
  type Host = { editMobileLayout(): void; suspend?(): void; resume?(): void };
  const host = (p: ConsolePage): Host => (p.ctl as unknown as { host: Host }).host;
  /** A release build's page, signed out, no dialog open yet. */
  const boot = (): ConsolePage => { const p = bootConsole(document, window, sampleAdapters(), { keymap: false }); p.ctl.flipState(1); return p; };
  const signInLower = (p: ConsolePage): void => {
    p.ctl.padPress('triangle');
    expect(p.ctl.S.overlay).toBe('signin');
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
    expect(shiftKey().classList.contains('is-on')).toBe(false);
    p.ctl.siKey(1, 0);                                                     // q
    expect(p.ctl.S.si.text).toBe('q');
  };

  it('the touch layout editor: Shift held as it opens and let go inside it is not held once it closes', () => {
    page = boot();
    key('keydown', { key: 'Shift', shiftKey: true });
    host(page).editMobileLayout();
    key('keyup', { key: 'Shift' });                                        // inside the editor: the console's input is closed
    editor.closed!();
    signInLower(page);
  });

  it('a launched page (suspend, then resume): Shift held as it suspends and let go meanwhile is not held at resume', () => {
    page = boot();
    key('keydown', { key: 'Shift', shiftKey: true });
    host(page).suspend!();
    key('keyup', { key: 'Shift' });
    host(page).resume!();
    signInLower(page);
  });
});

/**
 * The fresh reader's finding 1 (#1111's fix-forward at 17888b2f4a): the held Shift redrew the whole sheet, and in pad
 * mode -- the menu keys set it (`input.ts` keyPress) -- before the real field has the focus, a redraw hands the document's
 * focus to the pad's on-screen key (`render/frame.ts`). Shift+Tab then wrapped to the last control (`onSignInTab` found
 * no control at the focus), and Shift+Enter on a tabbed button pressed the pad's key: its capital typed into the password.
 * The held Shift changes the on-screen keyboard only. jsdom has no native Tab: "Tab twice" is the focus put there.
 */
describe('the held Shift leaves the focus where Tab put it (pad mode, before the field is typed in)', () => {
  /** Keys sent where a browser sends them: to the focused element (bubbling to the window). */
  const keyAt = (type: 'keydown' | 'keyup', init: KeyboardEventInit): KeyboardEvent => {
    const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
    (document.activeElement ?? document.body).dispatchEvent(e);
    return e;
  };
  /** `onSignInTab`'s own list: the sheet's controls a Tab walks, the on-screen keys left out. */
  const tabbable = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#overlay .cx-signin :is(button:enabled,input:enabled,a[href]):not([tabindex="-1"]):not(.cx-osk__key)')];
  /** The sign-in open, pad mode by a menu key (ArrowRight: the pad's key moves to w), the focus Tabbed to a button. */
  const signInTabbed = (): { p: ConsolePage; at: HTMLElement } => {
    const p = openSignIn();
    page = p;
    keyAt('keydown', { key: 'ArrowRight' });
    expect(p.ctl.S.input).toBe('pad');
    expect(p.ctl.S.si.typing).toBe(false);
    expect((document.activeElement as HTMLElement).classList.contains('cx-osk__key')).toBe(true);   // the pad's key has it
    const at = tabbable().find((c, i) => i > 0 && c.tagName === 'BUTTON');
    expect(at, 'a button a Tab reaches past the first control').toBeDefined();
    at!.focus();
    return { p, at: at! };
  };

  it('Shift+Tab on the sign-in steps back from the tabbed control: the focus stays on it, the capitals still show', () => {
    const { p, at } = signInTabbed();
    keyAt('keydown', { key: 'Shift', shiftKey: true });
    expect(letters()).toBe('QWERTYUIOPASDFGHJKLZXCVBNM');
    expect(shiftKey().classList.contains('is-on')).toBe(true);
    expect(document.activeElement).toBe(at);
    const tab = keyAt('keydown', { key: 'Tab', shiftKey: true });
    expect(tab.defaultPrevented, 'onSignInTab leaves a step back inside the list to the browser').toBe(false);
    expect(document.activeElement).toBe(at);
    keyAt('keyup', { key: 'Shift' });
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
    expect(document.activeElement).toBe(at);
    expect(p.ctl.S.si.text).toBe('');
  });

  it('Shift+Enter on a tabbed button is the button\'s own: nothing is typed into the password', () => {
    const { p, at } = signInTabbed();
    keyAt('keydown', { key: 'Shift', shiftKey: true });
    const enter = keyAt('keydown', { key: 'Enter', code: 'Enter', shiftKey: true });
    expect(enter.target).toBe(at);
    expect(enter.defaultPrevented, 'the button\'s native activation, not Cross').toBe(false);
    expect(p.ctl.S.si.text).toBe('');
  });

  it('Search: Shift held and let go leaves the focus on the tabbed control; the keys show the capitals meanwhile', () => {
    page = bootConsole(document, window, sampleAdapters(), { keymap: false });
    page.ctl.openSearch();
    page.render();
    keyAt('keydown', { key: 'ArrowRight' });
    expect(page.ctl.S.input).toBe('pad');
    const at = document.querySelector<HTMLElement>('#overlay .cx-dialog button:not(.cx-osk__key)');
    expect(at, 'a control of the Search sheet that is not a key').not.toBeNull();
    at!.focus();
    keyAt('keydown', { key: 'Shift', shiftKey: true });
    expect(letters()).toBe('QWERTYUIOPASDFGHJKLZXCVBNM');
    expect(document.activeElement).toBe(at);
    keyAt('keyup', { key: 'Shift' });
    expect(letters()).toBe('qwertyuiopasdfghjklzxcvbnm');
    expect(document.activeElement).toBe(at);
  });
});
