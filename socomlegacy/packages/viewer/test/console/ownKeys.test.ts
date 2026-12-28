// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { FIELD_ID, SEARCH_ID } from '../../src/console/render/overlay';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { PAGE_RULES, ruleApplies, type MediaEnv } from './cascade';
import { mountShell } from './shell';

/**
 * LATER 3236 (the owner, 2026-12-22T05:12:34Z; a browser adaptation): over the launcher's on-screen keyboard, on a device
 * with one of its own, a button that opens that one and puts the on-screen one away. The sign-in never shows a finger the
 * on-screen keyboard (`src/console/signIn.css`; the owner accepted the form as it is), so it has no button.
 */
let page: ConsolePage, coarse: boolean, media: EventTarget;
beforeEach(() => {
  vi.useFakeTimers();
  coarse = true; media = new EventTarget();
  vi.stubGlobal('matchMedia', (q: string) => Object.assign(q === '(pointer: coarse)' ? media : new EventTarget(), { matches: q === '(pointer: coarse)' && coarse, media: q }));
  mountShell(document);
});
afterEach(() => { page?.dispose(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const search = (): void => { page = bootConsole(document, window, sampleAdapters(), { keymap: false }); page.ctl.openSearch(); page.render(); };
const button = (): HTMLButtonElement | null => document.querySelector('#overlay .cx-ownkeys');
const own = (): boolean => document.documentElement.hasAttribute('data-own-keys');
const field = (): HTMLInputElement => document.getElementById(SEARCH_ID) as HTMLInputElement;
const say = (s: string): void => { field().value = s; field().dispatchEvent(new Event('input', { bubbles: true })); };

describe('Search on a tablet', () => {
  it('the on-screen keyboard is up, the button directly above it', () => {
    search();
    expect(own()).toBe(false);
    expect(button()!.textContent).toBe('Use device keyboard');
    expect(button()!.nextElementSibling!.classList.contains('cx-osk')).toBe(true);
  });

  it('pressed: the field takes the focus in the press and the on-screen one is put away; pressed again it is back, the text kept', () => {
    search();
    button()!.click();
    expect([own(), document.activeElement === field(), button()!.textContent]).toEqual([true, true, 'On-screen keyboard']);
    say('frost');
    button()!.click();
    expect([own(), page.ctl.S.q.text, document.activeElement === field()]).toEqual([false, 'frost', false]);
  });

  it('the device\'s keyboard closed brings the on-screen one back; a tap on the field never shows both', () => {
    search();
    document.querySelector<HTMLElement>('#overlay .cx-field__box')!.click();
    expect(own()).toBe(true);
    field().blur();
    vi.advanceTimersByTime(1);
    expect(own()).toBe(false);
  });

  it('a phone\'s curly quote is the plain one, the length the same; no corrected words, no capitals', () => {
    search();
    say('it\u2019s ' + 'x'.repeat(80));
    expect(page.ctl.S.q.text).toBe(('it\'s ' + 'x'.repeat(80)).slice(0, 64));
    expect(['autocapitalize', 'autocorrect', 'spellcheck'].map((a) => field().getAttribute(a))).toEqual(['none', 'off', 'false']);
  });

  it.each([true, false])('curly quotes and long dashes in Search and the text field: plain on a touch device (%s), as typed anywhere else', (touch) => {
    coarse = touch;
    const typed = '\u201cit\u2019s\u201d \u2014', want = touch ? '"it\'s" -' : typed;
    search();
    say(typed);
    expect(page.ctl.S.q.text).toBe(want);
    page.ctl.S.overlay = 'field';
    page.ctl.S.fd = { target: { kind: 'new-name' }, text: '', kr: 1, kc: 0, shift: false, typing: false, error: '' };
    page.render();
    const text = document.getElementById(FIELD_ID) as HTMLInputElement;
    text.value = typed;
    text.dispatchEvent(new Event('input', { bubbles: true }));
    expect(page.ctl.S.fd.text).toBe(want);
  });

  it('the next dialog starts on the on-screen keyboard; the sign-in has no button', () => {
    search();
    button()!.click();
    page.ctl.S.overlay = null; page.ctl.render();
    page.ctl.openSignIn(); page.render();
    expect([own(), button()]).toEqual([false, null]);
  });

  it('a device with a mouse has neither button nor mark; it follows a change while open', () => {
    coarse = false;
    search();
    expect([button(), document.documentElement.hasAttribute('data-device-keys')]).toEqual([null, false]);
    coarse = true; media.dispatchEvent(new Event('change'));
    button()!.click();
    coarse = false; media.dispatchEvent(new Event('change'));
    expect([button(), own()]).toEqual([null, false]);
  });
});

describe('the sheet', () => {
  const hides = (end: string, env: MediaEnv, marks: string): boolean => PAGE_RULES.some((r) => /display:\s*none/.test(r.body)
    && r.sel.some((s) => s.endsWith(end) && s.includes(marks)) && ruleApplies(r, env));
  it('puts the on-screen keyboard away under data-own-keys, but never from a pad nor under a press still landing', () => {
    const rule = PAGE_RULES.filter((r) => r.sel.some((s) => s.includes('[data-own-keys]')));
    expect(rule.map((r) => r.sel)).toEqual([[':root[data-console][data-own-keys]:not([data-input="pad"]):not([data-osk-hold]) .cx-osk']]);
  });
  it('shows the button only where that keyboard shows: a tablet, not the phone layouts that never draw it', () => {
    const bare = (env: MediaEnv): boolean => PAGE_RULES.some((r) => /display:\s*none/.test(r.body) && r.sel.includes('.cx-ownkeys') && ruleApplies(r, env));
    expect(bare({ w: 820, h: 1180, pointer: 'coarse' })).toBe(false);
    expect([bare({ w: 390, h: 844, pointer: 'coarse' }), bare({ w: 844, h: 390, pointer: 'coarse' })]).toEqual([true, true]);
    expect(hides(' .cx-ownkeys', { w: 820, h: 1180, pointer: 'coarse' }, '[data-input="pad"]')).toBe(true);
  });
});
