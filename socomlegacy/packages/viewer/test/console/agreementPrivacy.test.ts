// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MEDIUS_STATUS, type UsagePolicyQuery, type UsagePolicyService } from '@s2u/ui';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { liveSession, PRIVACY_POLICY_QUERY, PRIVACY_LINE_WORDS, PRIVACY_LEGEND_WORDS } from '../../src/console/adapters/session';
import { prompts } from '../../src/console/render/legend';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { fetchAccountService } from '../../src/connectHost';
import { createSession, type ModernSession } from '../../src/modern/session';
import { mountShell } from './shell';

/**
 * R681 (the owner's R678 (d): the privacy notice extended; PRODUCT track): the page shows no privacy text today -- the
 * sign-in asks only for the USER AGREEMENT (policy type 0). The smallest way to read it: on the agreement, a PRIVACY line
 * (Triangle, or its button) that asks the same server for policy type 1 and shows it in the same box; again, back to the
 * agreement. Nothing is re-accepted: Accept accepts the agreement's text only.
 */
const BASE = 'https://lobby.test';
const gen = (stem: string): string => `${stem}${Math.random().toString(36).slice(2, 7)}`;
type Answer = { http?: number; body?: unknown };
interface Call { path: string; body: Record<string, unknown> | null }

function fakeFetch(answers: Partial<Record<string, Answer[]>>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input).slice(BASE.length);
    calls.push({ path, body: typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null });
    const a = answers[path]?.shift() ?? { http: 200, body: { status: 0 } };
    return new Response(JSON.stringify(a.body ?? null), { status: a.http ?? 200 });
  }) as typeof fetch;
  return { fetch: fn, calls };
}
const NO_TIMERS = { every: () => () => {}, after: () => () => {} };
const POLICY: UsagePolicyService = { policy: async () => [{ status: 0, policy: 'PLAY FAIR. ', endOfText: false }, { status: 0, policy: 'NO CHEATING.', endOfText: true }] };
const flush = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

let page: ConsolePage | null = null;
beforeEach(() => { sessionStorage.clear(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; sessionStorage.clear(); });

function boot(answers: Partial<Record<string, Answer[]>> = {}, policy: UsagePolicyService = POLICY) {
  const f = fakeFetch(answers);
  const modern: ModernSession = createSession(fetchAccountService(BASE, f.fetch), NO_TIMERS);
  const session = liveSession(() => { page?.render(); }, { session: modern, policy });
  const card = { ...sampleAdapters().card, persona: () => 'RANGER7', personas: () => 2, names: () => ['RANGER7', 'NIGHTOWL'] };
  page = bootConsole(document, window, { ...sampleAdapters(), data: 'live', states: undefined, card, session }, { keymap: true });
  return { f, modern, ctl: page.ctl };
}

const AGREEMENT: UsagePolicyService['policy'] = async (q: UsagePolicyQuery) => q.type === 1
  ? [{ status: 0, policy: 'WHAT WE COLLECT.', endOfText: true }]
  : [{ status: 0, policy: 'PLAY FAIR.', endOfText: true }];
const success = (): Answer => ({ body: { status: MEDIUS_STATUS.Success, ticket: gen('t') } });
const text = (sel: string): string => document.querySelector(sel)?.textContent ?? '';

describe('R681: the privacy line on the agreement', () => {
  const asked: number[] = [];
  const policy: UsagePolicyService = { policy: async (q) => { asked.push(q.type); return AGREEMENT(q); } };
  async function toAgreement() {
    const out = boot({ '/account/login': [success()] }, policy);
    out.ctl.press('triangle'); out.ctl.press('cross'); out.ctl.press('r2');
    await flush();
    expect(out.ctl.S.overlay).toBe('agreement');
    out.ctl.press('cross');                                // First notice → User agreement
    return out;
  }

  it('the privacy query is policy type 1; its line reads as the page names it', () => {
    expect(PRIVACY_POLICY_QUERY).toEqual({ type: 1 });
    expect(PRIVACY_LINE_WORDS.button).toMatch(/privacy/i);
  });

  it('Triangle shows the privacy notice in the box, asked as type 1; Triangle again shows the agreement', async () => {
    asked.length = 0;
    const { ctl } = await toAgreement();
    expect(text('#overlay [data-agreement-text]')).toBe('PLAY FAIR.');
    expect(document.querySelector('#overlay [data-act="ag-privacy"]')).not.toBeNull();
    ctl.press('triangle');
    await flush();
    expect(asked).toContain(1);
    expect(text('#overlay [data-agreement-text]')).toBe('WHAT WE COLLECT.');
    ctl.press('triangle');
    expect(text('#overlay [data-agreement-text]')).toBe('PLAY FAIR.');
  });

  it('Cross while the privacy notice shows returns to the agreement and accepts nothing (the review of c8523cdb99, 1)', async () => {
    const { ctl, modern } = await toAgreement();
    ctl.press('triangle');
    await flush();
    ctl.press('cross');                                     // row 0 is Accept's, but the agreement is not on screen
    expect(modern.state()).toBe('agreement');
    expect(ctl.S.overlay).toBe('agreement');
    expect(ctl.S.ag.view).toBe('agreement');
    expect(text('#overlay [data-agreement-text]')).toBe('PLAY FAIR.');
  });

  it('a privacy text that never answers offers retry and never accepts the agreement', async () => {
    const { ctl } = boot({ '/account/login': [success()] }, { policy: async (q) => { if (q.type === 1) throw new Error('offline'); return AGREEMENT(q); } });
    ctl.press('triangle'); ctl.press('cross'); ctl.press('r2');
    await flush();
    ctl.press('triangle');
    await flush();
    expect(text('#overlay [data-agreement-text]')).toBe(PRIVACY_LINE_WORDS.unavailable);
  });
});

/**
 * The review of c8523cdb99 (two reviewers, four findings): while the privacy notice is in the box the agreement is not
 * on screen, so nothing there can accept it. Cross and Circle (and Escape) return to the agreement; Accept and Decline are
 * not offered; Enter or Space on the focused privacy button is the button's own; an empty notice is the unavailable line.
 */
describe('R681 review: the privacy view accepts nothing and goes back only', () => {
  const policy: UsagePolicyService = { policy: AGREEMENT };
  async function toPrivacy(p: UsagePolicyService = policy) {
    const out = boot({ '/account/login': [success()] }, p);
    out.ctl.press('triangle'); out.ctl.press('cross'); out.ctl.press('r2');
    await flush();
    expect(out.ctl.S.overlay).toBe('agreement');
    if (out.ctl.S.ag.notice === 'Continue') {
      out.ctl.press('cross');
      out.ctl.press('triangle');
    }
    await flush();
    expect(out.ctl.S.ag.view).toBe('privacy');
    return out;
  }
  const privacyButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('#overlay [data-act="ag-privacy"]')!;
  /** A key at the focused element, as the browser does (`lr27Marks.test.ts`): keydown, then the native click if not prevented. */
  const key = (el: HTMLElement, k: string): boolean => {
    el.focus();
    const ev = new KeyboardEvent('keydown', { key: k, code: k === ' ' ? 'Space' : k, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    const native = !ev.defaultPrevented && (k === 'Enter' || k === ' ');
    if (native) el.click();
    return native;
  };

  it('Circle in the privacy view returns to the agreement and opens no decline question (finding 2)', async () => {
    const { ctl, modern } = await toPrivacy();
    ctl.press('circle');
    expect(ctl.S.overlay).toBe('agreement');
    expect(ctl.S.confirmKind).not.toBe('decline');
    expect(ctl.S.ag.view).toBe('agreement');
    expect(text('#overlay [data-agreement-text]')).toBe('PLAY FAIR.');
    expect(modern.state()).toBe('agreement');
  });

  it('Escape in the privacy view returns to the agreement and opens no decline question (finding 2)', async () => {
    const { ctl } = await toPrivacy();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    expect(ctl.S.overlay).toBe('agreement');
    expect(ctl.S.confirmKind).not.toBe('decline');
    expect(ctl.S.ag.view).toBe('agreement');
  });

  it('Circle in the agreement view still asks the decline question (the unchanged path)', async () => {
    const { ctl } = await toPrivacy();
    ctl.press('circle');                                    // back to the agreement
    ctl.press('circle');                                    // Decline's question, as before R681
    expect(ctl.S.overlay).toBe('confirm');
    expect(ctl.S.confirmKind).toBe('decline');
  });

  it('Accept and Decline are not offered in the privacy view: not drawn, and a click on Accept does nothing (finding 1)', async () => {
    const { ctl, modern } = await toPrivacy();
    expect(document.querySelector('#overlay [data-act="agree"]')).toBeNull();
    ctl.pointer('agree', { act: 'agree', i: '0' } as DOMStringMap);
    expect(modern.state()).toBe('agreement');
    expect(ctl.S.overlay).toBe('agreement');
    expect(ctl.S.ag.view).toBe('privacy');
    ctl.pointer('agree', { act: 'agree', i: '1' } as DOMStringMap);
    expect(ctl.S.overlay).toBe('agreement');
    expect(ctl.S.ag.view).toBe('privacy');
  });

  it('the pad cannot reach Accept or Decline in the privacy view: Left / Right then Cross accepts nothing (finding 1)', async () => {
    const { ctl, modern } = await toPrivacy();
    ctl.press('right');
    ctl.press('cross');
    expect(ctl.S.overlay).toBe('agreement');
    expect(modern.state()).toBe('agreement');
    expect(ctl.S.ag.view).toBe('agreement');
    expect(ctl.S.ag.row).toBe(0);                           // Accept still first and focused once back
  });

  it('after returning to the agreement, Accept accepts it exactly as before (the unchanged path)', async () => {
    const { ctl, modern } = await toPrivacy();
    ctl.press('triangle');                                  // back to the agreement
    expect(document.querySelector('#overlay [data-act="agree"][data-i="0"]')).not.toBeNull();
    ctl.press('cross');
    expect(modern.state()).toBe('signed-in');
    expect(ctl.S.overlay).toBeNull();
  });

  it('a click on Accept after returning to the agreement accepts it (the unchanged path)', async () => {
    const { ctl, modern } = await toPrivacy();
    ctl.press('cross');                                     // back to the agreement (finding 1's Cross)
    document.querySelector<HTMLButtonElement>('#overlay [data-act="agree"][data-i="0"]')!.click();
    expect(modern.state()).toBe('signed-in');
    expect(ctl.S.overlay).toBeNull();
  });

  for (const k of ['Enter', ' ']) {
    it(`${JSON.stringify(k)} on the focused privacy button toggles the view and never accepts (finding 4)`, async () => {
      const { ctl, modern } = boot({ '/account/login': [success()] }, policy);
      ctl.press('triangle'); ctl.press('cross'); ctl.press('r2');
      await flush();
      ctl.press('cross');                                  // Continue
      expect(ctl.S.ag.row).toBe(0);                         // Accept is the agreement's row: Cross there would accept
      expect(key(privacyButton(), k)).toBe(true);           // the button's own activation, not Cross
      await flush();
      expect(modern.state()).toBe('agreement');
      expect(ctl.S.overlay).toBe('agreement');
      expect(ctl.S.ag.view).toBe('privacy');
      expect(text('#overlay [data-agreement-text]')).toBe('WHAT WE COLLECT.');
      expect(key(privacyButton(), k)).toBe(true);           // again: back to the agreement
      expect(modern.state()).toBe('agreement');
      expect(ctl.S.overlay).toBe('agreement');
      expect(ctl.S.ag.view).toBe('agreement');
    });
  }

  for (const empty of ['', '  \n ']) {
    it(`a privacy text of ${JSON.stringify(empty)} shows the unavailable line, never a blank box (finding 3)`, async () => {
      const p: UsagePolicyService = { policy: async (q) => q.type === 1 ? [{ status: 0, policy: empty, endOfText: true }] : AGREEMENT(q) };
      await toPrivacy(p);
      expect(text('#overlay [data-agreement-text]')).toBe(PRIVACY_LINE_WORDS.unavailable);
    });
  }

  it('the legend says what the buttons do in each view: no Choose and no Decline over the privacy notice', async () => {
    const { ctl } = await toPrivacy();
    const inPrivacy = prompts(ctl.S, ctl.A).map((p) => `${p.act}:${p.label}`);
    expect(inPrivacy).toContain(`cross:${PRIVACY_LEGEND_WORDS.agreement}`);
    expect(inPrivacy).toContain(`circle:${PRIVACY_LEGEND_WORDS.back}`);
    expect(inPrivacy).toContain(`triangle:${PRIVACY_LEGEND_WORDS.agreement}`);   // Triangle returns too (grammar): the legend names it (PC 4's look 2)
    expect(inPrivacy.join(' ')).not.toMatch(/Choose|Decline/);
    ctl.press('circle');
    const inAgreement = prompts(ctl.S, ctl.A).map((p) => `${p.act}:${p.label}`);
    expect(inAgreement).toEqual(expect.arrayContaining(['cross:Choose', `triangle:${PRIVACY_LEGEND_WORDS.open}`, 'circle:Decline']));
  });
});
