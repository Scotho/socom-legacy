// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { donationsHeaderHtml, mountDonations } from '../../src/console/donations';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { mountShell } from './shell';

/** An error in the donation box stays in the box: it hides for the rest of the visit, is reported once, and the page's
 *  redraw goes on (2026-12-22: an older engine threw in the box's text, and the launcher's redraw ended there). */
const seen = vi.hoisted(() => ({ fits: 0 }));
vi.mock('../../src/console/render/legend', async (original) => {
  const real = await original<typeof import('../../src/console/render/legend')>();
  return { ...real, fitLegend: (doc: Document) => { seen.fits++; real.fitLegend(doc); } };
});
const Real = Intl.NumberFormat;
const FAULT = 'a made-up fault in the donation total';
/** From here on the box's text throws, whatever its options: only money is formatted as a currency. */
const breakMoney = () => {
  Intl.NumberFormat = class extends Real {
    constructor(locale?: string, o: Intl.NumberFormatOptions = {}) { if (o.style === 'currency') throw new RangeError(FAULT); super(locale, o); }
  } as unknown as typeof Intl.NumberFormat;
};
const reply = () => new Response(JSON.stringify({ available: true, goalCents: 12500, raisedCents: 1000, currency: 'USD', month: '2026-11', timezone: 'America/Chicago', shown: true }));
const box = () => document.querySelector<HTMLElement>('[data-donations]')!;
beforeEach(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); });
afterEach(() => { Intl.NumberFormat = Real; vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('an error in the donation box', () => {
  let page: ConsolePage | null = null;
  afterEach(() => { page?.dispose(); page = null; });
  it('leaves the launcher\'s redraw finished: the hint bar fitted, the invite START checked', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T18:00:00Z'));
    vi.stubGlobal('fetch', vi.fn(async () => reply()));
    mountShell(document);
    const check = vi.fn();
    const adapters = sampleAdapters();
    adapters.invite = { waiting: () => '', pending: () => false, attach: () => ({ check, detach: () => undefined }) };
    page = bootConsole(document, window, adapters, { keymap: false });
    await vi.waitFor(() => { expect(box().hidden).toBe(false); });
    breakMoney(); seen.fits = 0; check.mockClear();
    expect(() => page!.render()).not.toThrow();
    expect(seen.fits).toBe(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(box().hidden).toBe(true);
    page.render();                                                     // the header drawn anew: the box stays away
    expect(box().hidden).toBe(true);
    expect(check).toHaveBeenCalledTimes(2);
    vi.clearAllTimers();
  });
});

describe('the box after its error', () => {
  const mount = (onDialogChange?: (open: boolean) => void) => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T18:00:00Z'));
    document.body.innerHTML = `<header id="header">${donationsHeaderHtml()}</header>`;
    const request = vi.fn(async () => reply());
    return { request, feature: mountDonations(document, window, { request: request as unknown as typeof fetch, ...(onDialogChange ? { onDialogChange } : {}) }) };
  };
  it('is hidden for the visit, reported once as an uncaught error, and asks central no more', async () => {
    const { request, feature } = mount();
    await feature.refresh();
    expect(box().hidden).toBe(false);
    breakMoney();
    feature.render(); feature.render();
    expect(box().hidden).toBe(true); expect(box().hasAttribute('inert')).toBe(true);
    expect(() => { vi.advanceTimersByTime(1); }).toThrow(FAULT);         // the page's error listener is what reports it
    const asked = request.mock.calls.length;
    Intl.NumberFormat = Real;
    feature.render(); await feature.refresh(); feature.setActive(false); feature.setActive(true);
    await vi.advanceTimersByTimeAsync(60_000);                           // no second report, no poll
    expect(request.mock.calls.length).toBe(asked);
    expect(box().hidden).toBe(true);
    feature.dispose();
  });
  it('takes its open dialog away and gives the input back', async () => {
    const changes: boolean[] = [];
    const { feature } = mount((open) => { changes.push(open); });
    await feature.refresh();
    breakMoney();
    document.querySelector<HTMLButtonElement>('[data-donate-open]')!.click();
    expect(document.querySelector('dialog')).toBeNull();
    expect(changes).toEqual([true, false]);
    vi.clearAllTimers(); feature.dispose();
  });
  it('keeps the error inside when closing its dialog throws as well, and reports both', async () => {
    const { feature } = mount((open) => { if (!open) throw new Error('a made-up fault at the close'); });
    await feature.refresh();
    breakMoney();
    const outside = vi.fn((e: ErrorEvent) => { e.preventDefault(); });   // jsdom hands a listener's error to the window
    window.addEventListener('error', outside);
    document.querySelector<HTMLButtonElement>('[data-donate-open]')!.click();
    window.removeEventListener('error', outside);
    expect(outside).not.toHaveBeenCalled();
    expect(box().hidden).toBe(true); expect(document.querySelector('dialog')).toBeNull();
    expect(() => { vi.advanceTimersToNextTimer(); }).toThrow(FAULT);
    expect(() => { vi.advanceTimersToNextTimer(); }).toThrow('at the close');
    vi.clearAllTimers(); feature.dispose();
  });
});
