// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAYER_PAGE_SEGMENT } from '@s2u/ui';
import {
  PLAYER_PAGE_MATCHES_LIMIT_ADAPTATION, PLAYER_PAGE_SEGMENT_ADAPTATION, mountPlayerPage, playerMatchesUrl, playerPageNameOf,
} from '../src/playerPage';
import type { PageResponse } from '../src/matchPage';

/**
 * LCM-12 (the LCM plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; LCM.R10, LCM.R11; the mockup
 * `docs/specs/assets/live-cards/pages.html` v9, its PLAYER view; product track, OT.R53 -- the project site's page, no
 * original): the player page `/player/<name>` over central's `/api/stats/player/<name>`, `/matches`, `/weapons` and
 * `/maps` -- the identity block, score, ladder position and medal, the career, recent matches paged (each opening
 * `/match/<id>`), kills by weapon and maps played; an unknown name, loading and error states. Names and data invented.
 * LATER 1798 stage 2c (the owner, 2026-11-29: "make sure the subpages match the theme, and we lean towards less wordyness
 * and a clean visual display"): the page left the project site's shell for the board's console look (`.sp`,
 * `src/site/statsPage.css`): the sky, the board's header, sheets, a stat grid, bars and list rows, one short line a state.
 */

const here = dirname(fileURLToPath(import.meta.url));
const STARTED = Date.UTC(2026, 10, 9, 2, 41);

const CAREER = {
  name: 'Ghostline', kills: 2140, respawnKills: 3402, plants: 84, defuses: 41, rescues: 17, timePlayed: 765_600, hitPct: 31, kd: 1.92, hsPct: 48.1,
  timePlayedText: '212 : 40', deaths: 1115, headShots: 1030, hostagesRescued: 10, vipsRescued: 7, games: 310, rating: 1667, clanTag: 'NSW',
  ladder: { position: 1, total: 312, rating: 1667, medal: 5 }, adaptations: [],
};

const matchRow = (i: number, over: Record<string, unknown> = {}) => ({
  match: {
    id: `41-${i}-${STARTED - i * 3_600_000}`, map: i % 2 ? 'MP2' : 'MP72', mapName: i % 2 ? 'Frostfire' : 'Crossroads', mode: 'DEMOLITION',
    startedAt: STARTED - i * 3_600_000, endedAt: STARTED - i * 3_600_000 + 31 * 60_000, ended: 'complete', counted: true, reason: null,
  },
  player: {
    name: 'Ghostline', bot: false, side: 0, joinedInProgress: false, playedMs: 1_860_000, kills: 14, deaths: 5, suicides: 0, teamKills: 0, headShots: 6,
    hits: 31, shots: 100, score: 42, bombsPlanted: 0, bombsDefused: 0, rescues: 0, roundsWon: i % 3 ? 4 : 2, roundsLost: i % 3 ? 2 : 4, assists: 2, damage: 0,
    ...over,
  },
});

const WEAPONS = {
  name: 'Ghostline', weapons: [
    { weapon: 'M4A1', counted: true, kills: 1000, headShots: 400, teamKills: 0 },
    { weapon: 'SR-25', counted: true, kills: 210, headShots: 150, teamKills: 0 },
    { weapon: 'M4A1', counted: false, kills: 102, headShots: 20, teamKills: 1 },
  ],
};
const MAPS = { name: 'Ghostline', maps: [{ map: 'MP72', mapName: 'Crossroads', matches: 64 }, { map: 'MP2', mapName: 'Frostfire', matches: 51 }] };

const res = (status: number, body: unknown): PageResponse => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/** A stub of central's stats routes for one player; every URL asked recorded. */
function central(o: { career?: unknown; status?: number; fail?: boolean; pages?: number; tracked?: boolean } = {}) {
  const asked: string[] = [];
  const pages = o.pages ?? 2;
  const fetch = async (url: string): Promise<PageResponse> => {
    asked.push(url);
    if (o.fail) throw new Error('offline');
    const [path, query = ''] = url.split('?');
    const q = new URLSearchParams(query);
    if (o.status !== undefined && o.status !== 200) return res(o.status, { error: 'not found' });
    if (/^\/api\/stats\/player\/[^/]+$/.test(path!)) return res(200, o.career ?? CAREER);
    if (path!.endsWith('/matches')) {
      const page = q.get('before') === null ? 0 : Number(q.get('before')!.replace('C', ''));
      const limit = Number(q.get('limit'));
      const rows = Array.from({ length: limit }, (_, i) => matchRow(page * limit + i + 1))
        .map((r) => (o.tracked === undefined ? r : { ...r, match: { ...r.match, assistsTracked: o.tracked } }));
      return res(200, { name: 'Ghostline', matches: rows, ...(page + 1 < pages ? { next: `C${page + 1}` } : {}) });
    }
    if (path!.endsWith('/weapons')) return res(200, WEAPONS);
    if (path!.endsWith('/maps')) return res(200, MAPS);
    return res(404, { error: 'not found' });
  };
  return { asked, fetch };
}

async function mount(name: string, c: ReturnType<typeof central>): Promise<HTMLElement> {
  mountPlayerPage(document, window, name, { fetch: c.fetch, now: () => STARTED });
  const root = document.querySelector<HTMLElement>('.sp')!;
  await vi.waitFor(() => expect(root.matches('[data-state="ready"], [data-state="missing"], [data-state="error"]')).toBe(true));
  await vi.waitFor(() => expect(root.querySelector('[data-loading]')).toBeNull());
  return root;
}

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const headings = (el: HTMLElement): string[] => [...el.querySelectorAll('main h2.sp-sec')].map((h) => text(h));
/** The career grid as [label, value] pairs. */
const stats = (el: HTMLElement): [string, string][] => [...el.querySelectorAll('.sp-career .sp-stat')].map((s) => [text(s.querySelector('dt')), text(s.querySelector('dd'))]);

afterEach(() => { document.body.replaceChildren(); document.title = ''; });

describe('LCM-12: the address and the URLs', () => {
  it('/player/<name> under the base is the player page, its name decoded; anything else is not', () => {
    expect(playerPageNameOf('/player/Ghostline')).toBe('Ghostline');
    expect(playerPageNameOf('/socomlegacy/player/Ghost%20Line', '/socomlegacy/')).toBe('Ghost Line');
    expect(playerPageNameOf('/player/a%26b%3C/')).toBe('a&b<');
    for (const p of ['/', '/player', '/player/', '/players/x', '/match/1', '/player/a/b', '/player/%E0%A4%A']) expect(playerPageNameOf(p), p).toBeNull();
  });

  it('LCM-16: the segment is the site table\'s, written as a leaf constant (the page does not load the @s2u/ui index)', () => {
    expect(PLAYER_PAGE_SEGMENT_ADAPTATION).toBe(PLAYER_PAGE_SEGMENT);
  });

  it('a page of matches asks limit and, after the first, before=<the cursor> -- the name and cursor encoded', () => {
    expect(PLAYER_PAGE_MATCHES_LIMIT_ADAPTATION).toBe(10);
    expect(playerMatchesUrl('Ghost Line&x', null)).toBe('/api/stats/player/Ghost%20Line%26x/matches?limit=10');
    expect(playerMatchesUrl('Ghostline', 'NDEtMS0x')).toBe('/api/stats/player/Ghostline/matches?limit=10&before=NDEtMS0x');
    expect(playerMatchesUrl('Ghostline', 'a+b/=')).toBe('/api/stats/player/Ghostline/matches?limit=10&before=a%2Bb%2F%3D');
  });
});

describe('LCM-12 / LATER 1798 2c: the page renders each section from the stats routes, in the board\'s console look', () => {
  it('asks the four routes for the name, encoded', async () => {
    const c = central();
    await mount('Ghost Line', c);
    for (const u of ['/api/stats/player/Ghost%20Line', '/api/stats/player/Ghost%20Line/matches?limit=10', '/api/stats/player/Ghost%20Line/weapons', '/api/stats/player/Ghost%20Line/maps']) {
      expect(c.asked, u).toContain(u);
    }
  });

  it('the head: the way back (Play, Leaderboard), the identity (medal, tag, the name the h1), the rank and the score', async () => {
    const root = await mount('Ghostline', central());
    expect([...root.querySelectorAll('nav.sp-crumbs li')].map((li) => text(li))).toEqual(['Play', 'Leaderboard', 'Ghostline']);
    expect(root.querySelector('nav.sp-crumbs a[href="/leaderboard"]')).not.toBeNull();
    expect(root.querySelector('nav.sp-crumbs a.sp-home[href="/"]')).not.toBeNull();
    const ident = root.querySelector('.sp-hero .project-ident')!;
    expect(ident.classList.contains('project-ident--lg')).toBe(true);
    expect(ident.firstElementChild?.classList.contains('project-ident-medal')).toBe(true);
    expect(ident.querySelector('.project-ident-medal img')?.getAttribute('src')).toBe('/api/medals/5.png');
    expect(text(ident.querySelector('.project-ident-tag'))).toBe('[NSW]');
    expect(text(ident.querySelector('h1.project-ident-name'))).toBe('Ghostline');
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('.sp-hero .sp-trim')?.getAttribute('aria-hidden')).toBe('true');
    expect(text(root.querySelector('.sp-rank'))).toBe('No. 1 of 312');
    expect(text(root.querySelector('.sp-hero-score'))).toBe('1,667 Score');
    expect(document.title).toBe('Ghostline · SOCOM II Legacy');
  });

  it('the head is the most-played map\'s still; one that fails vanishes', async () => {
    const root = await mount('Ghostline', central());
    const still = root.querySelector<HTMLImageElement>('img.sp-hero-still')!;
    expect(still.getAttribute('src')).toBe('/api/maps/MP72/still.png');
    expect(root.querySelector('.sp-hero')!.classList.contains('is-still')).toBe(true);
    still.dispatchEvent(new Event('error'));
    expect(root.querySelector('img.sp-hero-still')).toBeNull();
    expect(root.querySelector('.sp-hero')!.classList.contains('is-still')).toBe(false);
  });

  it('off the ladder: no medal and no empty slot (LCM-20: the head fits its medal), no tag, "Not on the ladder"', async () => {
    const root = await mount('Ghostline', central({ career: { ...CAREER, clanTag: '', ladder: null } }));
    expect(root.querySelector('.sp-hero .project-ident-medal')).toBeNull();
    expect(root.querySelector('.sp-hero .project-ident')?.classList.contains('project-ident--no-medal')).toBe(true);
    expect(root.querySelector('.sp-hero .project-ident img')).toBeNull();
    expect(root.querySelector('.sp-hero .project-ident-tag')).toBeNull();
    expect(text(root.querySelector('.sp-rank'))).toBe('Not on the ladder');
  });

  it('a failed medal vanishes from the head and takes its slot with it', async () => {
    const root = await mount('Ghostline', central());
    root.querySelector('.sp-hero .project-ident-medal img')!.dispatchEvent(new Event('error'));
    expect(root.querySelector('.sp-hero .project-ident-medal')).toBeNull();
  });

  it('the career: one stat grid of labels and numbers -- the kills, the deaths, the ratios, the objectives, games and time; respawn kills chipped ours', async () => {
    const root = await mount('Ghostline', central());
    expect(headings(root)).toEqual(['Career', 'Recent matches', 'Kills by weapon', 'Maps played']);
    expect(stats(root)).toEqual([
      ['Kills', '2,140'], ['Deaths', '1,115'], ['K/D', '1.92'], ['Headshot %', '48.1%'], ['Accuracy', '31%'], ['Games', '310'], ['Time played', '212 : 40'],
      ['Plants', '84'], ['Defuses', '41'], ['Rescues', '17'], ['Kills (respawn) Ours', '3,402'],
    ]);
    const respawn = [...root.querySelectorAll('.sp-career .sp-stat')].at(-1)!;
    expect(text(respawn.querySelector('.sp-chip'))).toBe('Ours');
    // less text: no explanatory sentence under a section's label
    expect(root.querySelector('.sp-career p')).toBeNull();
  });

  it('W, L and W/L lead the grid where central serves them, with the win share drawn', async () => {
    const root = await mount('Ghostline', central({ career: { ...CAREER, wins: 180, losses: 120, wl: 1.5 } }));
    expect(stats(root).slice(0, 3)).toEqual([['W', '180'], ['L', '120'], ['W/L', '1.50']]);
    expect(root.querySelector<HTMLElement>('.sp-career .sp-wlbar i')?.style.width).toBe('60%');
    expect(root.querySelector('.sp-career .sp-wlbar')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('recent matches: each row opens /match/<id>, with map, mode, date, length, result and K / D, score; its name a sentence', async () => {
    const root = await mount('Ghostline', central());
    const rows = [...root.querySelectorAll<HTMLAnchorElement>('a.sp-mrow')];
    expect(rows).toHaveLength(10);
    const first = matchRow(1).match;
    expect(rows[0]!.getAttribute('href')).toBe(`/match/${encodeURIComponent(first.id)}`);
    expect(text(rows[0]!.querySelector('.sp-mrow-map'))).toBe('Frostfire');
    expect(text(rows[0]!)).toContain('DEMOLITION');
    expect(text(rows[0]!)).toContain('31 min');
    expect(text(rows[0]!)).toContain('ET');
    expect(text(rows[0]!.querySelector('.sp-mrow-res'))).toBe('Win 4–2');
    expect(rows[0]!.querySelector('.sp-mrow-res')?.getAttribute('data-result')).toBe('win');
    expect(text(rows[2]!.querySelector('.sp-mrow-res'))).toBe('Loss 2–4');
    expect(text(rows[0]!.querySelector('.sp-mrow-kd'))).toBe('14 / 5 K / D');
    expect(text(rows[0]!.querySelector('.sp-mrow-score'))).toBe('42 Score');
    expect(rows[0]!.getAttribute('aria-label')).toMatch(/^Frostfire, DEMOLITION, .* ET: win 4–2, 14 kills 5 deaths, score 42$/);
    expect(rows[0]!.querySelector('.sp-mrow-chev')?.getAttribute('aria-hidden')).toBe('true');
    // the map's still through the stylesheet's custom property, no inline background (chrome_classes.test.ts)
    expect(rows[0]!.querySelector<HTMLElement>('.sp-mrow-still')!.style.getPropertyValue('--sp-still')).toBe(`url("/api/maps/${first.map}/still.png")`);
    expect(rows.every((r) => r.hasAttribute('data-sp-item'))).toBe(true);
  });

  // Assists everywhere, gap D (product track; LCM-6b's STATS_ASSISTS_TRACKED_ADAPTATION): a match whose assists are counts
  // shows K / D / A; one whose are not (an older host's, or a header without the flag) keeps K / D -- never a 0 that is no count
  it('assists everywhere D: the row of a tracked match reads K / D / A and says the assists; an untracked one K / D, no 0', async () => {
    const tracked = await mount('Ghostline', central({ tracked: true }));
    const row = tracked.querySelector<HTMLAnchorElement>('a.sp-mrow')!;
    expect(text(row.querySelector('.sp-mrow-kd'))).toBe('14 / 5 / 2 K / D / A');
    expect(row.getAttribute('aria-label')).toMatch(/14 kills 5 deaths 2 assists, score 42$/);
    for (const c of [central({ tracked: false }), central()]) {
      document.body.replaceChildren();
      const root = await mount('Ghostline', c);
      const r = root.querySelector<HTMLAnchorElement>('a.sp-mrow')!;
      expect(text(r.querySelector('.sp-mrow-kd'))).toBe('14 / 5 K / D');
      expect(r.getAttribute('aria-label')).not.toMatch(/assist/);
    }
  });

  it('paging: "Older matches" asks before=<next>, appends, focuses the first new row and says how many came', async () => {
    const c = central({ pages: 2 });
    const root = await mount('Ghostline', c);
    const more = root.querySelector<HTMLButtonElement>('button.sp-more')!;
    expect(more.classList.contains('sp-btn')).toBe(true);
    more.click();
    await vi.waitFor(() => expect(root.querySelectorAll('a.sp-mrow')).toHaveLength(20));
    expect(c.asked).toContain('/api/stats/player/Ghostline/matches?limit=10&before=C1');
    expect(root.querySelector('button.sp-more')).toBeNull();
    expect(document.activeElement).toBe(root.querySelectorAll('a.sp-mrow')[10]);
    expect(text(root.querySelector('.sp-more-status'))).toBe('10 more matches');
  });

  it('no matches: one short line', async () => {
    const c = central();
    const fetch = async (url: string): Promise<PageResponse> => (url.includes('/matches') ? res(200, { name: 'Ghostline', matches: [] }) : c.fetch(url));
    mountPlayerPage(document, window, 'Ghostline', { fetch, now: () => STARTED });
    await vi.waitFor(() => expect(text(document.querySelector('.sp-matches .sp-none'))).toBe('No matches yet.'));
  });

  it('kills by weapon: counted and uncounted summed, most first; maps played: a count per map -- each a sheet of bars', async () => {
    const root = await mount('Ghostline', central());
    expect([...root.querySelectorAll('.sp-weapons .sp-bar')].map((w) => text(w))).toEqual(['M4A1 1,102', 'SR-25 210']);
    expect([...root.querySelectorAll('.sp-maps .sp-bar')].map((w) => text(w))).toEqual(['Crossroads 64', 'Frostfire 51']);
    expect(root.querySelector('.sp-weapons')?.classList.contains('sp-sheet')).toBe(true);
    const meter = root.querySelector<HTMLElement>('.sp-weapons .sp-bar-m')!;
    expect(meter.getAttribute('aria-hidden')).toBe('true');
    expect(meter.style.getPropertyValue('--sp-bar-w')).toBe('100%');
  });

  it('a hostile name and clan tag are text, never markup', async () => {
    const root = await mount('Harrow<b>&"', central({ career: { ...CAREER, name: 'Harrow<b>&"', clanTag: '<i>&' } }));
    expect(root.querySelector('h1 b, .project-ident-tag i')).toBeNull();
    expect(text(root.querySelector('h1'))).toBe('Harrow<b>&"');
    expect(text(root.querySelector('.sp-hero .project-ident-tag'))).toBe('[<i>&]');
    expect(document.title).toBe('Harrow<b>&" · SOCOM II Legacy');
  });
});

describe('LCM-12 / LATER 1798 2c: the unknown name, loading and error states -- one short line each', () => {
  it('an unknown name: "No player by that name", the way to the leaderboard, no section', async () => {
    const root = await mount('Nobody', central({ status: 404 }));
    expect(root.getAttribute('data-state')).toBe('missing');
    expect(text(root.querySelector('h1'))).toBe('No player by that name');
    expect(root.querySelector('main a.sp-btn[href="/leaderboard"]')).not.toBeNull();
    expect(headings(root)).toEqual([]);
    expect(document.title).toBe('Player not found · SOCOM II Legacy');
  });

  it('loading: the name as the title already, and a status line', () => {
    mountPlayerPage(document, window, 'Ghostline', { fetch: () => new Promise(() => {}), now: () => STARTED });
    const root = document.querySelector('.sp')!;
    expect(root.getAttribute('data-state')).toBe('loading');
    expect(text(root.querySelector('h1'))).toBe('Ghostline');
    expect(text(root.querySelector('.sp-load[role="status"]'))).toBe('Loading…');
    expect(document.title).toBe('Ghostline · SOCOM II Legacy');
  });

  it('a failed load says so in one line, and Try again reads again', async () => {
    const c = central({ fail: true });
    const root = await mount('Ghostline', c);
    expect(root.getAttribute('data-state')).toBe('error');
    expect(text(root.querySelector('.sp-state--error h2'))).toBe('Stats did not load');
    const retry = root.querySelector<HTMLButtonElement>('.sp-state--error button.sp-btn')!;
    expect(text(retry)).toBe('Try again');
    const before = c.asked.length;
    retry.click();
    await vi.waitFor(() => expect(c.asked.length).toBeGreaterThan(before));
  });

  it('a section that fails alone says so, with its own Try again; the rest stand', async () => {
    const c = central();
    let weaponsDown = true;
    const fetch = async (url: string): Promise<PageResponse> => (url.endsWith('/weapons') && weaponsDown ? res(500, null) : c.fetch(url));
    mountPlayerPage(document, window, 'Ghostline', { fetch, now: () => STARTED });
    await vi.waitFor(() => expect(text(document.querySelector('.sp-weapons .sp-fail p'))).toBe('Did not load.'));
    expect(document.querySelectorAll('a.sp-mrow').length).toBe(10);
    weaponsDown = false;
    document.querySelector<HTMLButtonElement>('.sp-weapons .sp-fail button')!.click();
    await vi.waitFor(() => expect(document.querySelectorAll('.sp-weapons .sp-bar').length).toBe(2));
  });
});

describe('LATER 1798 2c: keyboard and pad -- the board\'s grammar on the recent matches', () => {
  const key = (k: string): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
    return e;
  };

  it('Down moves onto the first match row and on down the list; Up back; Circle (Escape) goes back to the leaderboard', async () => {
    const opened: string[] = [];
    mountPlayerPage(document, window, 'Ghostline', { fetch: central().fetch, now: () => STARTED, open: (href) => { opened.push(href); } });
    const root = document.querySelector<HTMLElement>('.sp')!;
    await vi.waitFor(() => expect(root.querySelectorAll('a.sp-mrow')).toHaveLength(10));
    const rows = [...root.querySelectorAll<HTMLElement>('a.sp-mrow')];
    expect(key('ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(rows[0]);
    key('ArrowDown');
    expect(document.activeElement).toBe(rows[1]);
    key('ArrowUp');
    expect(document.activeElement).toBe(rows[0]);
    key('Escape');
    expect(opened).toEqual(['/leaderboard']);
  });

  it('a stopped page hears no key', async () => {
    const opened: string[] = [];
    const page = mountPlayerPage(document, window, 'Ghostline', { fetch: central().fetch, now: () => STARTED, open: (href) => { opened.push(href); } });
    await vi.waitFor(() => expect(document.querySelectorAll('a.sp-mrow')).toHaveLength(10));
    page.stop();
    expect(key('Escape').defaultPrevented).toBe(false);
    expect(opened).toEqual([]);
  });
});

describe('LATER 1798 2c: the styles live in the stats pages\' stylesheet, on the launcher\'s tokens', () => {
  it('the recent matches and the side sheets fold to one column below 1100 px; site.css keeps no player rule', () => {
    const css = readFileSync(resolve(here, '../src/site/statsPage.css'), 'utf8');
    expect(css).toMatch(/@media \(max-width: 1099px\) \{[^@]*\.sp-cols \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
    expect(readFileSync(resolve(here, '../src/projectSite/site.css'), 'utf8')).not.toMatch(/project-player-/);
  });
});

describe('LCM-16 review fold: the error title and the empty older page', () => {
  it('a failed load sets its own title', async () => {
    await mount('Ghostline', central({ fail: true }));
    expect(document.title).toBe('Player stats did not load · SOCOM II Legacy');
  });

  it('an "Older matches" answer with no rows says so and leaves focus on the list, not the body', async () => {
    const c = central({ pages: 2 });
    const fetch = async (url: string): Promise<PageResponse> => (url.includes('before=') ? res(200, { name: 'Ghostline', matches: [] }) : c.fetch(url));
    mountPlayerPage(document, window, 'Ghostline', { fetch, now: () => STARTED });
    const root = document.querySelector<HTMLElement>('.sp')!;
    await vi.waitFor(() => expect(root.querySelector('button.sp-more')).not.toBeNull());
    const more = root.querySelector<HTMLButtonElement>('button.sp-more')!;
    more.focus();
    more.click();
    await vi.waitFor(() => expect(root.querySelector('button.sp-more')).toBeNull());
    expect(text(root.querySelector('.sp-more-status'))).toBe('No older matches');
    const rows = root.querySelectorAll('a.sp-mrow');
    expect(document.activeElement).toBe(rows[rows.length - 1]);
  });
});

// DAY-STILLS-2 (product track, a browser adaptation: the original has no Day maps): the player page's head (the most-played
// map, the `/maps` entry's `variant`) and each recent match's thumbnail (the row's `variant`, DAY-VARIANT-STATS) ask the
// variant's still at `/api/maps/<STEM>/<variant>/still.png`; a plain entry or row the stem's route as before.
describe("DAY-STILLS-2: the player page asks a Day entry's and a Day row's still", () => {
  it("the head's most-played Day map and a Day row ask the Day still; a plain row the stem's", async () => {
    const c = central();
    const fetch = async (url: string): Promise<PageResponse> => {
      const path = url.split('?')[0]!;
      if (path.endsWith('/maps')) return res(200, { name: 'Ghostline', maps: [{ map: 'MP5', variant: 'day', mapName: 'Abandoned (Day)', matches: 90 }, ...MAPS.maps] });
      const r = await c.fetch(url);
      if (!path.endsWith('/matches')) return r;
      const body = await r.json() as { matches: { match: Record<string, unknown> }[] };
      body.matches[0]!.match = { ...body.matches[0]!.match, map: 'MP5', mapName: 'Abandoned (Day)', variant: 'day' };
      return res(200, body);
    };
    const root = await mount('Ghostline', { asked: c.asked, fetch });
    expect(root.querySelector('img.sp-hero-still')?.getAttribute('src')).toBe('/api/maps/MP5/day/still.png');
    const thumbs = [...root.querySelectorAll<HTMLElement>('.sp-mrow-still')].map((t) => t.style.getPropertyValue('--sp-still'));
    expect(thumbs[0]).toBe('url("/api/maps/MP5/day/still.png")');
    expect(thumbs[1]).toBe(`url("/api/maps/${matchRow(2).match.map}/still.png")`);
  });
});
