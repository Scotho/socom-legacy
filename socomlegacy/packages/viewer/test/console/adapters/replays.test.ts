// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../../src/console/app';
import { liveReplays } from '../../../src/console/adapters/replays';
import { sampleAdapters } from '../../../src/console/sampleAdapters';
import { CATS, type Adapters, type DiscState } from '../../../src/console/state';
import { prompts } from '../../../src/console/render/legend';
import { accountReplaySource, httpReplaySource } from '../../../src/modern/replays/data';
import { resultWords } from '../../../src/modern/replays/view';
import { BASE, fakeFetch, fakeSession, TICKET } from '../../modern/lobbies/fixtures';
import { answer } from '../../modern/replays/answer';
import { mountShell } from '../shell';

/**
 * The console launcher's replays adapter (slice 2, part h): the signed-in account's recorded matches from the match
 * server's `GET /replays` with the session's ticket (`../../src/modern/replays/data` `httpReplaySource`, here over a
 * faked `fetch`), newest first; signed out "Sign in to see your replays"; the three failures in the Replays section's
 * words, each with its retry; the list a pushed screen opened from one item (ActionList README), each row's watch locked
 * "Needs disc" until the disc is in. Generated values only. A browser adaptation with no original (OT.R28).
 */
let page: ConsolePage | null = null;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; vi.useRealTimers(); });
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(10); };

const entry = (id: string, startedAt: string, map = 'MP2'): Record<string, unknown> => ({
  id, room: `${map}/classic`, map, rules: 'classic', startedAt, seconds: 754, players: [{ name: 'Alpha', team: 'seals' }, { name: 'Bravo', team: null }],
});
const LISTING = { replays: [entry('00000000000000a1', '2026-10-01T10:00:00Z'), entry('00000000000000b2', '2026-10-03T21:30:00Z', 'MP51')] };

function boot(answer: Parameters<typeof fakeFetch>[0][string], o: { signedIn?: boolean; disc?: DiscState } = {}) {
  const f = fakeFetch({ '/replays?mine=1': answer });
  const session = fakeSession(o.signedIn ? 'signed-in' : 'signed-out');
  const replays = liveReplays(() => { page?.render(); }, { source: httpReplaySource(BASE, f.fetch), session });
  const sample = sampleAdapters();
  const disc = o.disc ?? 'ready';
  const A: Adapters = {
    ...sample, data: 'live', states: undefined, replays,
    disc: { ...sample.disc, state: () => disc },
    session: { ...sample.session, signedIn: () => session.state() === 'signed-in' },
  };
  page = bootConsole(document, window, A, { keymap: true });
  openReplays();
  return { f, ctl: page.ctl, session };
}
function openReplays(): void {
  page!.ctl.pointer('cat', { i: String(CATS.findIndex((c) => c.id === 'profile')) });
  page!.ctl.press('down'); page!.ctl.press('cross');
  expect(page!.ctl.S.screen).toBe('replays');
}
const crossLabel = () => prompts(page!.ctl.S, page!.ctl.A).find((p) => p.k === 'cross')?.label;
// LR-11: the Replays screen's status line is an info row (its title the label, its line the hint).
const items = (): { title: string; sub: string }[] => [...document.querySelectorAll('#stage .cx-item, #stage [data-act="replay-status"]')].map((e) => ({
  title: e.querySelector('.cx-item__title, .cx-r__label')!.textContent!, sub: e.querySelector('.cx-item__sub, .cx-r__hint')!.textContent!,
}));

describe('the replays adapter', () => {
  it('signed out: no request; the nested action and legend ask for sign-in', async () => {
    const { f, ctl } = boot({ body: LISTING });
    await flush();
    expect(f.calls).toHaveLength(0);
    expect(items()).toEqual([{ title: 'Sign in to see your replays', sub: 'The matches you played on this server appear here once you are signed in.' }]);
    expect(crossLabel()).toBe('Sign in');
    ctl.press('cross');
    expect(ctl.S.overlay).toBe('signin');
  });

  it('signed in: Profile opens the list with the bearer, newest first and its count', async () => {
    const { f, ctl } = boot({ body: LISTING }, { signedIn: true });
    await flush();
    expect(f.calls[0]).toMatchObject({ method: 'GET', auth: `Bearer ${TICKET}` });
    expect(document.querySelector('#stage .cx-browse__foot')!.textContent).toContain('2 saved');
    expect(ctl.S.screen).toBe('replays');
    // LUI-7: the Browse rows -- the map, two lines under it (the rules; the length and the date), the players at the right
    const rows = [...document.querySelectorAll('#stage .cx-browse__row')].map((r) => [
      r.querySelector('.cx-tv-name')!.textContent, ...[...r.querySelectorAll('.cx-tv-sub')].map((x) => x.textContent), r.querySelector('.cx-tv-fig')!.textContent,
    ]);
    expect(rows.map((r) => r[0])).toEqual(['Vigilance', 'Frostfire']);
    expect(rows[0]!.slice(1)).toEqual(['classic', "12:34 · 2026-10-03", '2']);
    expect(document.querySelector('#stage .cx-browse__card .cx-browse__action')!.textContent).toContain('Watch');
    ctl.press('circle');
    expect([ctl.S.screen, CATS[ctl.S.cat]!.id, ctl.S.item[ctl.S.cat]]).toEqual(['home', 'profile', 1]);
  });

  it("REPLAY-STILLS through the live adapter (the owner, 2026-11-22: 'use the same images that other leaderboard or match cards use'): the row keeps the record's stem, so the focused drawer draws the map's still, alt the map's name", async () => {
    boot({ body: LISTING }, { signedIn: true });
    await flush();
    // LUI-7: the drawer is the Browse card, its map slot the card's hero
    const img = document.querySelector<HTMLImageElement>('#stage .cx-browse__card .cx-browse__hero img');
    expect(img, 'the card draws the still, not the text (MN-1 put the display name in the row, so the stem test never passed)').not.toBeNull();
    expect(img!.getAttribute('src')).toMatch(/^\/api\/maps\/MP\d{1,2}\/still\.png$/);
    expect(img!.getAttribute('alt')).toBe(document.querySelector('#stage .cx-browse__card h2.cx-tv-hero')!.textContent);
    expect(document.querySelector('#stage .cx-browse__card .cx-browse__hero')!.textContent).not.toMatch(/Map picture from your disc/);
  });

  it('without the disc each watch is locked: Needs disc', async () => {
    const { ctl } = boot({ body: LISTING }, { signedIn: true, disc: 'empty' });
    await flush();
    expect(document.querySelector('#stage .cx-browse__card .cx-browse__action')!.textContent).toContain('Needs disc');
    ctl.press('cross');
    expect(ctl.S.legendError).toBe('Watching a replay needs your disc: Cross on Play, or the disc mark.');   // LR-24 (was: Home, then Disc)
  });

  it('none recorded: the prototype\'s empty item, its Refresh asking again', async () => {
    const { f, ctl } = boot({ body: { replays: [] } }, { signedIn: true });
    await flush();
    expect(items()[0]!.title).toBe('No replays yet');
    expect(crossLabel()).toBe('Refresh');
    document.querySelector<HTMLElement>('#stage [data-act="replay-status"]')!.click();   // LR-11: the status info row
    await flush();
    expect(f.calls).toHaveLength(2);
    expect(ctl.S.toast).toBe('Replays refreshed. None yet.');
    ctl.press('square'); await flush();
    expect(f.calls).toHaveLength(3);
  });

  it('the failures are the Replays section\'s words, with the retry', async () => {
    for (const [answer, title] of [['reject', 'Server unreachable'], [{ status: 404 }, 'No replays on this server'], [{ status: 500 }, 'The list could not be read']] as const) {
      page?.dispose();
      mountShell(document);
      const { f } = boot(answer, { signedIn: true });
      await flush();
      expect(items()[0]!.title).toBe(title);
      expect(crossLabel()).toBe('Try again');
      page!.ctl.press('cross'); await flush();
      expect(f.calls).toHaveLength(2);
      expect(document.querySelector('#stage [data-act="replay-status"] .cx-r__label')!.textContent).toBe(title);
    }
  });

  it("the review's item 3 (RV-4 on the release path): the drawer says the record's result in resultWords' words; a record without one says none", async () => {
    const result = { round: 1, winner: null, wins: { seal: 0, terrorist: 0 }, matchOver: false };
    const { ctl } = boot({ body: { replays: [{ ...entry('00000000000000a1', '2026-10-01T10:00:00Z'), result }, entry('00000000000000b2', '2026-10-03T21:30:00Z', 'MP51')] } }, { signedIn: true });
    await flush();
    // LUI-7: the drawer is the Browse card; the result line stands under the rounds strip in the card's own part
    expect(document.querySelector('#stage .cx-browse__card [data-field="result"]')).toBeNull();      // b2, newest, no result
    expect(document.querySelector('#stage .cx-browse__card .cx-replays__result')).toBeNull();
    ctl.press('down');                                                                          // a1, its result
    const dd = document.querySelector<HTMLElement>('#stage .cx-browse__card [data-field="result"]')!;
    expect(dd.textContent).toBe(resultWords(result));
    expect(dd.textContent).toBe('SEALs 0 – 0 Terrorists · Cut short');
    expect(dd.dataset['end']).toBe('cut-short');
    expect(dd.previousElementSibling!.classList.contains('cx-replays__strip')).toBe(true);
  });

  it('RV-4 on the release path: an answer with `next` pages through the route\'s `?before=` on the down press at the last row', async () => {
    const f = fakeFetch({
      '/replays?mine=1': { body: { replays: [entry('00000000000000b2', '2026-10-03T21:30:00Z', 'MP51')], next: 'c1' } },
      '/replays?mine=1&before=c1': { body: { replays: [entry('00000000000000a1', '2026-10-01T10:00:00Z')] } },
    });
    const session = fakeSession('signed-in');
    const replays = liveReplays(() => { page?.render(); }, { source: httpReplaySource(BASE, f.fetch), session });
    const sample = sampleAdapters();
    page = bootConsole(document, window, { ...sample, data: 'live', states: undefined, replays, session: { ...sample.session, signedIn: () => true } }, { keymap: true });
    openReplays();
    await flush();
    expect(document.querySelector<HTMLElement>('#stage [data-more]')!.textContent).toContain('More matches');
    page.ctl.press('down');
    await flush();
    expect(f.calls.map((c) => c.url)).toEqual([`${BASE}/replays?mine=1`, `${BASE}/replays?mine=1&before=c1`]);
    expect(f.calls[1]).toMatchObject({ method: 'GET', auth: `Bearer ${TICKET}` });
    expect([...document.querySelectorAll('#stage .cx-browse__row .cx-tv-name')].map((n) => n.textContent)).toEqual(['Vigilance', 'Frostfire']);
    expect(document.querySelector('#stage [data-more]')).toBeNull();
    expect(page.ctl.S.rp.row).toBe(0);
  });

  it('signing in asks for the list; signing out drops it', async () => {
    const { f, session } = boot({ body: LISTING });
    session.set('signed-in');
    await flush();
    expect(f.calls).toHaveLength(1);
    expect(document.querySelectorAll('#stage .cx-browse__row')).toHaveLength(2);
    session.set('signed-out');
    page!.render();
    expect(items()[0]!.title).toBe('Sign in to see your replays');
  });

  it('loading says it is reading; refresh is reachable without entering a match', async () => {
    const { f, ctl } = boot('hang', { signedIn: true });
    expect(items()[0]!.title).toBe('Reading your replays…');
    expect(crossLabel()).toBe('Refresh');
    f.set('/replays?mine=1', { body: LISTING });
    ctl.press('cross'); await flush();
    expect(document.querySelectorAll('#stage .cx-browse__row')).toHaveLength(2);
  });

  it('the signed-out status button opens sign-in by pointer too', async () => {
    const { ctl, f } = boot({ body: LISTING });
    document.querySelector<HTMLElement>('#stage [data-act="replay-status"]')!.click();   // LR-11: the status info row
    expect(ctl.S.overlay).toBe('signin');
    expect(f.calls).toHaveLength(0);
  });
});

/**
 * LUI-8 (docs/plans/2026-12-09-launcher-submenus.md, row LUI-8; LATER 2236, the launcher half): the console list reads
 * central `/account/replays` (`../../../src/modern/replays/data` `accountReplaySource`) -- the signed-in profile and the
 * profiles saved in this browser -- and each row says its result from the record; a row a saved profile played names that
 * profile as you in the card Players fact and takes its side. Generated names only. A browser adaptation (OT.R53).
 */
describe("LUI-8: the list over the profiles saved in this browser", () => {
  const RESULT = { round: 4, winner: 'terrorist', wins: { seal: 1, terrorist: 3 }, matchOver: true };
  const row = (id: string, startedAt: string, profiles: { id: number; name: string }[], result?: unknown): Record<string, unknown> => ({
    id, room: 'MP2/classic', map: 'MP2', rules: 'classic', startedAt, seconds: 754,
    players: [{ name: 'Me', team: 'seal' }, { name: 'Bravo', team: 'terrorist' }].filter((p) => p.name === 'Me' ? profiles.some((q) => q.name === 'Me') : true),
    profiles, ...(result ? { result } : {}),
  });
  const ME = { id: 1, name: 'Me' }, BRAVO = { id: 2, name: 'Bravo' };

  function bootAccount(body: unknown) {
    const f = fakeFetch({ '/account/replays': { body } });
    const session = fakeSession('signed-in');
    const replays = liveReplays(() => { page?.render(); }, { source: accountReplaySource(BASE, f.fetch), session });
    const sample = sampleAdapters();
    page = bootConsole(document, window, { ...sample, data: 'live', states: undefined, replays, session: { ...sample.session, signedIn: () => true } }, { keymap: true });
    openReplays();
    return f;
  }
  const fig = (): string | null | undefined => document.querySelector('#stage .cx-browse__row.is-focused .cx-tv-fig')?.textContent;
  const players = (): string | undefined => [...document.querySelectorAll('#stage .cx-browse__card .cx-browse__facts dt')]
    .find((d) => d.textContent === 'Players')?.nextElementSibling?.textContent ?? undefined;

  it("a row carries the result its recording holds, with the bearer on /account/replays", async () => {
    const f = bootAccount({ replays: [row('00000000000000a1', '2026-10-01T10:00:00Z', [ME], RESULT)], profiles: [ME, BRAVO] });
    await flush();
    expect(f.calls.map((c) => c.url)).toEqual([`${BASE}/account/replays`]);
    expect(f.calls[0]).toMatchObject({ method: 'GET', auth: `Bearer ${TICKET}` });
    expect(fig()).toBe('LOST 1-3');                                   // Me played SEALs; the Terrorists won 3 rounds to 1
    expect(document.querySelector('#stage .cx-browse__card [data-field="result"]')!.textContent).toBe(resultWords(RESULT as Parameters<typeof resultWords>[0]));
  });

  it("a row a saved profile played names that profile as you and takes its side", async () => {
    bootAccount({ replays: [row('00000000000000b2', '2026-10-03T21:30:00Z', [BRAVO], RESULT)], profiles: [ME, BRAVO] });
    await flush();
    expect(fig()).toBe('WON 3-1');                                    // Bravo played Terrorists
    expect(players()).toBe('Bravo (you)');
  });

  it("with no source given the live list asks /account/replays at the account base", async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL) => { urls.push(String(u)); return answer(200, { replays: [], profiles: [] }); }));
    try {
      const r = liveReplays(() => undefined, { session: fakeSession('signed-in') });
      await flush();
      expect(urls).toHaveLength(1);
      expect(new URL(urls[0]!, 'http://localhost').pathname).toBe('/account/replays');
      expect(r.count()).toBe(0);
      r.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/**
 * LUI-8, the box reds in test/modern/overlaySync.test.ts: the in-game overlay keeps the list it read before LUI-8
 * (`/replays?mine=1`, no cookies sent from inside a running match: MU2-12 keeps the overlay quiet); only the console page
 * reads the profiles saved in this browser. `savedProfiles: false` is the overlay (`src/console/adapters/index.ts`).
 */
describe("LUI-8: the overlay keeps the account own list", () => {
  it("with savedProfiles false and no source the live list asks /replays?mine=1 only", async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL) => { urls.push(String(u)); return answer(200, { replays: [] }); }));
    try {
      const r = liveReplays(() => undefined, { session: fakeSession('signed-in'), savedProfiles: false });
      await flush();
      expect(urls.map((u) => { const x = new URL(u, 'http://localhost'); return `${x.pathname}${x.search}`; })).toEqual(['/replays?mine=1']);
      r.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
