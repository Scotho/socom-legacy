// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import type { Adapters } from '../../src/console/state';
import { mountShell } from './shell';

/**
 * LUI-14, the review finding C (a browser adaptation, CX.R6: the mouse and touch are release inputs too): every control
 * the Service record draws answers a click with the press it stands for, through the launcher click path (`data-act`):
 * the card Refresh is Square (the page read again), a refused record block is its Try again (the same read), the
 * signed-out block is its Sign in (Cross), a row focuses (read only). The section heads and the blocks with no button
 * hint are text, never a control. No button on the screen is without its act.
 */
let page: ConsolePage | null = null;
beforeEach(() => { mountShell(document); });
afterEach(() => { page?.dispose(); page = null; });

const OK = { kind: 'signed-in', name: 'testtango01', rank: null, record: { kind: 'ok', clan: 'None', friends: 1, ignored: 0, ladder: 'Posted', note: null, rows: [{ label: 'SCORE:', value: '120' }, { label: 'KILLS:', value: '9' }] }, loadouts: { kind: 'ok', missions: [] } };
const REFUSED = { ...OK, record: { kind: 'failed', words: 'Server unavailable.' } };
const OUT = { kind: 'signed-out', line: 'Sign in to see your service record.' };

function boot(view: unknown) {
  const A: Adapters = sampleAdapters();
  const retry = vi.fn();
  if ((view as { kind: string }).kind === 'signed-out') A.session = { ...A.session, signedIn: () => false };
  A.profile = {
    open: () => {}, record: () => view, standing: () => null, retry, locked: () => null, follow: () => {},
    personas: () => ({ kind: 'unreadable', line: '' }), editor: () => ({ kind: 'gone' }),
  } as unknown as NonNullable<Adapters['profile']>;
  const ctl = (page = bootConsole(document, window, A, { keymap: true })).ctl;
  ctl.doAct('record');
  ctl.render();
  return { ctl, retry };
}
const screen = (): HTMLElement => document.querySelector<HTMLElement>('#stage .cx-screen[data-key="record"]')!;
const click = (el: Element | null): void => { expect(el, 'the control is drawn').not.toBeNull(); (el as HTMLElement).click(); };

describe('LUI-14 finding C: a click on each record control runs its action', () => {
  it('read: the card Refresh reads the page again', () => {
    const { retry } = boot(OK);
    click(screen().querySelector('.cx-browse__card .cx-browse__action[data-act]'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('refused: the record block is a button, and its click is its Try again (the page read again)', () => {
    const { retry } = boot(REFUSED);
    click(screen().querySelector('.cx-browse__list [data-state="error"][data-act]'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('signed out: the block is a button, and its click opens the sign-in', () => {
    const { ctl } = boot(OUT);
    click(screen().querySelector('.cx-browse__list [data-state][data-act]'));
    expect(ctl.S.overlay).toBe('signin');
  });

  it('a row click focuses it and does nothing more', () => {
    const { ctl, retry } = boot(OK);
    click(screen().querySelectorAll('.cx-browse__list .cx-browse__row')[1] ?? null);
    expect(ctl.S.pf.rec).toBe(1);
    expect([ctl.S.screen, ctl.S.overlay, retry.mock.calls.length]).toEqual(['record', null, 0]);
  });

  for (const [name, view] of [['read', OK], ['refused', REFUSED], ['signed out', OUT]] as const) {
    it(`${name}: no button without its act; the section heads and a block with no button hint are text`, () => {
      boot(view);
      expect([...screen().querySelectorAll('button:not([data-act])')].map((b) => b.outerHTML)).toEqual([]);
      expect(screen().querySelector('.cx-record__head[data-act], .cx-record__head button')).toBeNull();
      for (const st of screen().querySelectorAll('[data-state]')) expect(st.hasAttribute('data-act'), st.outerHTML).toBe(st.querySelector('.cx-state__hint') !== null);
    });
  }
});

/**
 * LATER 2380 (and its second filing, LATER 2393; a browser adaptation, CX.R6): Refresh on the Service record keeps the
 * pad's focus on its row. The read again sets the record to loading (`../../src/console/adapters/profile` `load`), its
 * section then has no rows, and the draw's clamp (`../../src/console/render/profile` `normalizeProfile`) had pulled the focus to
 * the first row, where it stayed when the record came back.
 */
describe('LATER 2380: Refresh keeps the focused row', () => {
  const LOADING = { ...OK, record: { kind: 'loading' } };
  it('down to a row, Square, the record read again: the focus is on the same row', () => {
    let view: unknown = OK;
    const A: Adapters = sampleAdapters();
    const retry = vi.fn(() => { view = LOADING; });
    A.profile = {
      open: () => {}, record: () => view, standing: () => null, retry, locked: () => null, follow: () => {},
      personas: () => ({ kind: 'unreadable', line: '' }), editor: () => ({ kind: 'gone' }),
    } as unknown as NonNullable<Adapters['profile']>;
    const ctl = (page = bootConsole(document, window, A, { keymap: true })).ctl;
    ctl.doAct('record');
    ctl.render();
    ctl.press('down'); ctl.press('down');
    expect(ctl.S.pf.rec).toBe(2);
    ctl.press('square');                                                     // Refresh: the record read again
    expect(retry).toHaveBeenCalledTimes(1);
    ctl.render();                                                            // drawn while it loads
    view = OK;                                                               // the read answers
    ctl.render();
    expect(ctl.S.pf.rec, 'the focus kept on its row').toBe(2);
    expect(document.querySelector('#stage .cx-browse__row.is-focused')?.getAttribute('data-fk')).toBe(document.querySelectorAll('#stage .cx-browse__row')[2]?.getAttribute('data-fk'));
  });
});
