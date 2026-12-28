// @vitest-environment jsdom
/**
 * LATER 1798 stage 2b (the owner's chosen ORIGINAL B, "launcher console", 2026-11-29; product track, OT.R53, a browser
 * adaptation throughout): the `/leaderboard` page over central's `/api/ladder/leaders`, `/board`, `/weapons` and `/find`,
 * rendered from fixtures with a stub fetch. It keeps the rulings the page carried (LCM.R11 the top 3 as cards and the
 * table from No. 4, 25 a page; LCM.R13 the 13 boards and the 3 periods, the 5 tab boards with their No. 1; LCM.R12 the
 * game's ranking said only on Score over all time; the kills board's weapon filter; find; the address; dispose) and
 * draws them in the launcher's console look. It reads central and changes nothing the game does. Names invented.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  accText, boardUrl, COLUMN_BOARDS_ADAPTATION, findUrl, hsText, LEADERBOARD_FIRST_ROW_ADAPTATION, LEADERBOARD_PAGE_SIZE_ADAPTATION,
  LEADERBOARD_STALE_AFTER_ADAPTATION, LEADERBOARD_UNKNOWN_WEAPON_ADAPTATION, leaderboardPage, leadersUrl, mountLeaderboard, pageFromForPos,
  pageStarts, queryOf, stateOf, weaponsUrl, type LeaderboardDeps, type LeaderboardFetch,
} from '../src/leaderboard/leaderboardPage';
import { footerLine } from '../src/projectSite/components';

const here = dirname(fileURLToPath(import.meta.url));

interface Row {
  pos: number; name: string; clan: string | null; medal: number | null; score: number; kills: number; deaths: number; kd: number; hsPct: number;
  hitPct: number; plants: number; defuses: number; rescues: number; objectives: number; assists: number; timeSec: number; games: number;
  respawnKills: number; assistGames?: number; topMap?: string | null; topMapName?: string | null; topMapVariant?: 'day' | 'night';
  weaponKills?: number; weaponHeadShots?: number; wins?: number; losses?: number; wl?: number;
}

function row(pos: number, name: string, over: Partial<Row> = {}): Row {
  return {
    pos, name, clan: null, medal: 5, score: 2000 - pos * 10, kills: 1000 - pos, deaths: 500, kd: 1.5, hsPct: 40.5, hitPct: 22, plants: 3,
    defuses: 2, rescues: 1, objectives: 6, assists: 9, timeSec: 7_380, games: 50, respawnKills: 4, assistGames: 3, ...over,
  };
}

const LEADERS = (period: string) => ({
  period, qualifier: 100,
  boards: {
    score: row(1, 'Ghostline', { score: 1667 }), kills: row(1, 'Ghostline', { kills: 2140 }), kd: row(1, 'Ghostline', { kd: 1.92 }),
    hs: row(1, 'Cinder', { hsPct: 52 }), objectives: row(1, 'Dragnet', { objectives: 161 }),
  },
  top3: [
    { ...row(1, 'Ghostline', { clan: 'NSW', score: 1667, medal: 5 }), topMap: 'MP72', topMapName: 'Invented Crossing' },
    { ...row(2, 'Cinder', { clan: 'RZR', medal: 4 }), topMap: null, topMapName: null },
    { ...row(3, 'Kestrel', { medal: null }), topMap: 'MP2', topMapName: 'Invented Port' },
  ],
});

/** The answers' own build time (central's `at`). */
const AT = Date.UTC(2026, 10, 10, 22, 5);
const WEAPON_SINCE = Date.UTC(2026, 10, 6, 14, 0);
const WEAPONS = [{ weapon: 'M4A1', kills: 1204 }, { weapon: 'SR-25', kills: 300 }];
/** LATER 1798 stage 6: the first counted complete match's start (central's `winsSince`). */
const WINS_SINCE = Date.UTC(2026, 10, 3, 9, 0);
/** LATER 1798 stage 6: the clans' board, invented. */
const CLANS = [
  { pos: 1, tag: 'NSW', name: 'Invented Seals', members: 12, score: 1800, wins: 20, losses: 5, wl: 4, games: 27 },
  { pos: 2, tag: null, name: 'Untagged Invented', members: 3, score: 1200 },   // LATER 1894: an older central's row, no W/L
  ...Array.from({ length: 28 }, (_, i) => ({ pos: i + 3, tag: `T${i}`, name: `Clan ${i + 3}`, members: 2, score: 1000 - i, wins: i, losses: 3, wl: Math.round((i * 100) / 3) / 100, games: i + 3 })),
];
/** LATER 1894: a week's clans, invented (the sum of the members' period Score). */
const WEEK_CLANS = [
  { pos: 1, tag: 'RZR', name: 'Invented Razors', members: 2, score: 64 }, { pos: 2, tag: 'NSW', name: 'Invented Seals', members: 3, score: 41 },
];

function board(by: string, period: string, from: number, count: number, total: number, names?: string[], o: { weapon?: string; wl?: boolean } = {}) {
  const n = Math.max(0, Math.min(count, total - from + 1));
  return {
    by, period, total, from, qualifier: ['kd', 'hs', 'hit'].includes(by) ? 100 : by === 'wl' ? 25 : null, assistsSince: null, winsSince: WINS_SINCE, at: AT,
    ...(o.weapon ? { weapon: o.weapon, weaponSince: WEAPON_SINCE } : {}),
    rows: Array.from({ length: n }, (_, i) => row(from + i, names?.[i] ?? `P${from + i}`, {
      clan: (from + i) % 2 ? 'TAG' : null,
      ...(o.weapon ? { weaponKills: 200 - from - i, weaponHeadShots: 50 } : {}),
      ...(o.wl ? { wins: 30, losses: 10, wl: 3 } : {}),
    })),
  };
}

/** A stub of central: answers each route from the fixtures above and records every URL asked. */
function central(total = 60, opts: { fail?: boolean; find?: Record<string, number>; wl?: boolean; clans?: number } = {}) {
  const asked: string[] = [];
  const fetchJson: LeaderboardFetch = async (url) => {
    asked.push(url);
    if (opts.fail) throw new Error('offline');
    const [path, query = ''] = url.split('?');
    const q = Object.fromEntries(query.split('&').filter(Boolean).map((kv) => kv.split('=').map(decodeURIComponent) as [string, string]));
    if (path === '/api/ladder/leaders') return { status: 200, body: LEADERS(q['period'] ?? 'all') };
    if (path === '/api/ladder/weapons') return { status: 200, body: { period: q['period'] ?? 'all', at: AT, weaponSince: WEAPON_SINCE, weapons: WEAPONS } };
    if (path === '/api/ladder/board') {
      const weapon = q['weapon'];
      if (weapon !== undefined && (q['by'] !== 'kills' || !WEAPONS.some((w) => w.weapon === weapon))) return { status: 400, body: { error: 'bad request' } };
      return { status: 200, body: board(q['by'] ?? 'score', q['period'] ?? 'all', Number(q['from'] ?? 1), Number(q['count'] ?? 25), total, undefined, { ...(weapon ? { weapon } : {}), wl: opts.wl ?? false }) };
    }
    if (path === '/api/ladder/clans') {
      const from = Number(q['from'] ?? 1);
      const count = Number(q['count'] ?? 25);
      // LATER 1894: a week's or a day's clans are central's own fold (WEEK_CLANS here)
      const own = (q['period'] !== undefined && q['period'] !== 'all' ? WEEK_CLANS : CLANS).slice(0, opts.clans ?? CLANS.length);
      // LATER 1894: by=wins|wl re-rank (central's rankClans), positions from 1; wl only clans with 10 matches played as a clan
      const by = q['by'] ?? 'score';
      const n = (r: Record<string, unknown>, k: string): number => (typeof r[k] === 'number' ? r[k] as number : 0);
      const all = by === 'score' ? own : own.filter((r) => by !== 'wl' || n(r, 'games') >= 10)
        .sort((a, b) => n(b, by) - n(a, by)).map((r, i) => ({ ...r, pos: i + 1 }));
      return { status: 200, body: { by, total: all.length, from, count, qualifier: by === 'wl' ? 10 : null, winsSince: WINS_SINCE, rows: all.slice(from - 1, from - 1 + count) } };
    }
    if (path === '/api/ladder/find') {
      const pos = opts.find?.[q['name'] ?? ''];
      return pos === undefined ? { status: 404, body: { error: 'not found' } } : { status: 200, body: { pos, from: 1 + 25 * Math.floor((pos - 1) / 25) } };
    }
    return { status: 404, body: null };
  };
  return { asked, fetchJson };
}

const NOW = AT + 2 * 60_000;
async function mount(c: { fetchJson: LeaderboardFetch }, over: LeaderboardDeps = {}): Promise<HTMLElement> {
  const root = leaderboardPage({ fetchJson: c.fetchJson, base: '/', now: () => NOW, ...over });
  document.body.append(root);
  await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
  return root;
}
async function mountAt(search: string, c: { fetchJson: LeaderboardFetch }, over: LeaderboardDeps = {}): Promise<HTMLElement> {
  window.history.replaceState(null, '', `/leaderboard${search}`);
  return mount(c, over);
}

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const rowNames = (root: HTMLElement): string[] => [...root.querySelectorAll('.lb-table .lb-row .project-ident-name')].map((n) => text(n));
const lastAsk = (asked: string[], path: string): string => [...asked].reverse().find((u) => u.startsWith(path)) ?? '';
const railRow = (root: HTMLElement, by: string): HTMLButtonElement => root.querySelector<HTMLButtonElement>(`.lb-rail button[data-by="${by}"]`)!;
const period = (root: HTMLElement, p: string): HTMLButtonElement => root.querySelector<HTMLButtonElement>(`.lb-period button[data-period="${p}"]`)!;

afterEach(() => { document.body.replaceChildren(); window.history.replaceState(null, '', '/'); });

describe('the URLs and the paging (pure)', () => {
  it('builds each route\'s URL as central reads it', () => {
    expect(boardUrl('kills', 'week', 29)).toBe('/api/ladder/board?by=kills&period=week&from=29&count=25');
    expect(boardUrl('score', 'all', 1, 3)).toBe('/api/ladder/board?by=score&period=all&from=1&count=3');
    expect(leadersUrl('day')).toBe('/api/ladder/leaders?period=day');
    expect(findUrl('Ghost Line&x')).toBe('/api/ladder/find?name=Ghost%20Line%26x');
    expect(weaponsUrl('week')).toBe('/api/ladder/weapons?period=week');
  });

  it('LCM.R11: pages of 25 from No. 4: 4, 29, 54 ... and the page holding a position', () => {
    expect(LEADERBOARD_PAGE_SIZE_ADAPTATION).toBe(25);
    expect(LEADERBOARD_FIRST_ROW_ADAPTATION).toBe(4);
    expect(pageStarts(60)).toEqual([4, 29, 54]);
    expect(pageStarts(28)).toEqual([4]);
    expect(pageStarts(3)).toEqual([]);
    for (const [pos, from] of [[1, 4], [3, 4], [4, 4], [28, 4], [29, 29], [53, 29], [54, 54], [312, 304]] as const) expect(pageFromForPos(pos), String(pos)).toBe(from);
  });

  it('every sortable column maps to a board central serves; deaths sorts nothing', () => {
    expect(COLUMN_BOARDS_ADAPTATION).toMatchObject({
      score: 'score', kills: 'kills', kd: 'kd', hsPct: 'hs', hitPct: 'hit', objectives: 'objectives', plants: 'plants', defuses: 'defuses',
      rescues: 'rescues', assists: 'assists', timeSec: 'time', games: 'games', respawnKills: 'respawnKills',
    });
    expect(Object.keys(COLUMN_BOARDS_ADAPTATION)).not.toContain('deaths');
  });

  it('the address: board, period, page and (kills only) weapon, read by hand and written short', () => {
    expect(stateOf('?by=kills&weapon=M4A1%20Mod%20%26%20x&period=week')).toEqual({ by: 'kills', period: 'week', from: 4, weapon: 'M4A1 Mod & x', sort: 'score' });
    expect(stateOf('?by=kd&weapon=M4A1').weapon).toBeNull();
    expect(stateOf('?by=nope&period=%3Cx%3E&from=-3')).toEqual({ by: 'score', period: 'all', from: 4, weapon: null, sort: 'score' });
    expect(stateOf('?from=30').from).toBe(4);
    expect(queryOf({ by: 'kills', period: 'week', from: 4, weapon: 'SR-25 & co' })).toBe('?by=kills&period=week&weapon=SR-25%20%26%20co');
    expect(queryOf({ by: 'score', period: 'all', from: 4, weapon: 'M4A1' })).toBe('');
    expect(queryOf({ by: 'kills', period: 'all', from: 29, weapon: null })).toBe('?by=kills&from=29');
  });

  it('headshot % to one decimal, accuracy whole', () => {
    expect(hsText(39)).toBe('39.0%');
    expect(accText(22.5)).toBe('23%');
  });
});

describe('the console look: its own document, not the project site\'s shell', () => {
  it('a skip link to the main landmark, one h1 with its gold trim, a way back to the site, the sky', async () => {
    const root = await mount(central(60));
    expect(root.classList.contains('lb')).toBe(true);
    expect(root.classList.contains('sp')).toBe(true);                                  // LATER 1798 2c: the stats pages' one look
    expect(root.classList.contains('project-shell')).toBe(false);
    expect(root.querySelector('a.s2u-skip')?.getAttribute('href')).toBe('#lb-main');
    expect(root.querySelector('main#lb-main')).not.toBeNull();
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(text(root.querySelector('h1'))).toBe('Leaderboards');
    expect(root.querySelector('h1 .sp-trim')?.getAttribute('aria-hidden')).toBe('true');
    const back = root.querySelector<HTMLAnchorElement>('header.sp-top a.sp-home')!;
    expect(back.getAttribute('href')).toBe('/');
    expect(text(back)).toBe('Play');
    expect(back.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelector('.sp-sky')?.getAttribute('aria-hidden')).toBe('true');
  });

  // LATER 1891: the footer naming the release the board was built from (the shell's `footerLine('release')`, lost in 2b)
  it('LATER 1891: one footer line names the release the page was built from', async () => {
    const root = await mount(central(60));
    const feet = root.querySelectorAll('footer.lb-foot');
    expect(feet).toHaveLength(1);
    expect(text(feet[0])).toBe(footerLine('release'));
    expect(text(feet[0])).toMatch(/^Built from release \d+\.\d+\.\d+/);
  });

  it('every string is text: no prose paragraphs, no mock legend, no example chip', async () => {
    const root = await mount(central(60));
    expect(root.textContent).not.toMatch(/example|insignia|needs api|states demo/i);
    expect(root.textContent).not.toMatch(/admiral/i);
  });

  it('leaderboard/index.html loads the page module on the design system and keeps its description', () => {
    const html = readFileSync(resolve(here, '../leaderboard/index.html'), 'utf8');
    expect(html).toMatch(/<script type="module" src="\/src\/leaderboard\/main\.ts"><\/script>/);
    expect(html).toMatch(/href="\/src\/ds\/index\.css"/);
    expect(html).toMatch(/name="viewport"/);
    const d = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(d).toMatch(/Player Ranking/);
    expect(d).toMatch(/ours/);
  });

  it('main.ts loads the page\'s own stylesheet and not the project site\'s', () => {
    const src = readFileSync(resolve(here, '../src/leaderboard/main.ts'), 'utf8');
    expect(src).not.toMatch(/projectSite\/site\.css/);
    expect(src).toMatch(/import '\.\/leaderboard\.css';/);
    // LATER 1798 2c: the stats pages' shared look (statsPage.css: the tokens, the sky, the header) before the board's own
    expect(src.indexOf("import '../site/statsPage.css';")).toBeGreaterThan(-1);
    expect(src.indexOf("import '../site/statsPage.css';")).toBeLessThan(src.indexOf("import './leaderboard.css';"));
  });
});

describe('LCM.R11: the podium of three, the list from No. 4', () => {
  it('Nos. 1 to 3 as cards, No. 1 the first card (drawn centre and taller by the stylesheet), each on its map still or ink', async () => {
    const c = central(60);
    const root = await mount(c);
    expect(c.asked).toContain('/api/ladder/leaders?period=all');
    expect(c.asked).toContain('/api/ladder/board?by=score&period=all&from=4&count=25');
    const cards = [...root.querySelectorAll<HTMLElement>('.lb-podium .lb-card')];
    expect(cards.map((k) => text(k.querySelector('.project-ident-name')))).toEqual(['Ghostline', 'Cinder', 'Kestrel']);
    expect(cards.map((k) => k.dataset['place'])).toEqual(['1', '2', '3']);
    expect(cards[0]!.classList.contains('lb-card--first')).toBe(true);
    expect(text(cards[0]!.querySelector('.lb-pod-place'))).toBe('1');
    expect(cards[0]!.querySelector<HTMLElement>('.lb-card-img')?.style.backgroundImage).toContain('/api/maps/MP72/still.png');
    expect(cards[1]!.querySelector('.lb-card-img')).toBeNull();
    // the identity: the medal, the name, the clan tag
    const ident = cards[0]!.querySelector('.project-ident')!;
    expect(ident.querySelector('img')?.getAttribute('src')).toBe('/api/medals/5.png');
    expect(text(ident.querySelector('.project-ident-tag'))).toBe('[NSW]');
    expect(cards[2]!.querySelector('.project-ident-medal')).toBeNull();     // a card fits its medal: none, no slot
    expect(text(cards[0]!.querySelector('.lb-pod-val'))).toBe('1,667 Score');
  });

  it('the list: 25 rows from No. 4, each with its medal slot, name, tag, the board value, W, L, W/L, K/D and Games', async () => {
    const root = await mount(central(60));
    const list = root.querySelector('.lb-table')!;
    expect(list.getAttribute('role')).toBe('table');
    expect(rowNames(root)).toHaveLength(25);
    expect(rowNames(root)[0]).toBe('P4');
    const heads = [...list.querySelectorAll('.lb-lh [role="columnheader"]')].map((h) => text(h));
    expect(heads).toEqual(['#', 'Player', 'Score', 'W', 'L', 'W/L', 'K/D', 'Games']);
    const first = list.querySelector('.lb-row')!;
    expect(text(first.querySelector('[data-c="pos"]'))).toBe('4');
    expect(first.querySelector('.project-ident-medal')).not.toBeNull();
    expect(text(first.querySelector('[data-c="mv"]'))).toBe('1,960');
    expect(text(first.querySelector('[data-c="kd"]'))).toBe('1.50');
    expect(text(first.querySelector('[data-c="g"]'))).toBe('50');
    expect(text(root.querySelector('.lb-count'))).toBe('4–28 of 60');
  });

  it('W, L and W/L: a dash for a row without them (an older central); as served when a row carries them', async () => {
    const root = await mount(central(60));
    const first = root.querySelector('.lb-row')!;
    expect(['w', 'l', 'wl'].map((k) => text(first.querySelector(`[data-c="${k}"]`)))).toEqual(['–', '–', '–']);
    expect(root.querySelector('.lb-row .sp-wlbar')).toBeNull();
    expect(root.textContent).not.toContain('NaN');
    document.body.replaceChildren();
    const served = await mount(central(60, { wl: true }));
    const r = served.querySelector('.lb-row')!;
    expect(['w', 'l', 'wl'].map((k) => text(r.querySelector(`[data-c="${k}"]`)))).toEqual(['30', '10', '3.00']);
    expect(r.querySelector<HTMLElement>('.sp-wlbar i')?.style.width).toBe('75%');
  });

  it('the pager asks the next page from No. 29; the podium heads the first page only', async () => {
    const c = central(60);
    const root = await mount(c);
    root.querySelector<HTMLButtonElement>('.lb-pager button[aria-label="Page 2"]')!.click();
    await vi.waitFor(() => expect(rowNames(root)[0]).toBe('P29'));
    expect(lastAsk(c.asked, '/api/ladder/board')).toBe('/api/ladder/board?by=score&period=all&from=29&count=25');
    expect(text(root.querySelector('.lb-count'))).toBe('29–53 of 60');
    expect(root.querySelector('.lb-podium')).toBeNull();
    expect(root.querySelector('.lb-pager button[aria-current="page"]')?.getAttribute('aria-label')).toBe('Page 2');
    expect(window.location.search).toBe('?from=29');
  });

  it('a page button keeps the keyboard\'s place after the list is drawn again', async () => {
    const root = await mount(central(60));
    const two = root.querySelector<HTMLButtonElement>('.lb-pager button[aria-label="Page 2"]')!;
    two.focus();
    two.click();
    await vi.waitFor(() => expect(rowNames(root)[0]).toBe('P29'));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Page 2');
  });

  it('a board with three players or fewer has the cards and one line for the empty list', async () => {
    const root = await mount(central(3));
    expect(root.querySelectorAll('.lb-card')).toHaveLength(3);
    expect(text(root.querySelector('.sp-none'))).toBe('No one past No. 3');
  });
});

describe('the focused row expands; the detail card follows it', () => {
  it('the first item is focused at the start; a focused row shows its W/L bar or dash, top map still, top weapon, K/D, HS % and Games', async () => {
    const root = await mount(central(60));
    expect(root.querySelector('.lb-card--first')?.classList.contains('is-focus')).toBe(true);
    const r = root.querySelector<HTMLElement>('.lb-row')!;
    r.click();
    expect(r.classList.contains('is-focus')).toBe(true);
    expect(root.querySelectorAll('.is-focus')).toHaveLength(1);
    const more = r.querySelector('.lb-more')!;
    expect([...more.querySelectorAll('.lb-kv small')].map((s) => text(s))).toEqual(['W/L', 'Top map', 'Top weapon', 'K/D', 'HS %', 'Games']);
    expect(text(more.querySelector('[data-k="top-weapon"] b'))).toBe('–');
    expect(more.querySelector('.sp-still')?.classList.contains('is-ink')).toBe(true);    // no map served for a row: ink
  });

  it('the detail card: map still head, medal, name, clan, rank, the board value, W/L, stat grid, the open-record link', async () => {
    const root = await mount(central(60));
    const d = root.querySelector('aside.lb-detail')!;
    expect(d.getAttribute('aria-label')).toBe('Focused player');
    // the seat-boards review, item 1: the card is rebuilt on every focus move; the focused row is announced by focus itself
    expect(d.hasAttribute('aria-live')).toBe(false);
    expect(d.querySelector<HTMLElement>('.lb-d-still')?.style.backgroundImage).toContain('/api/maps/MP72/still.png');
    expect(text(d.querySelector('.lb-d-still-l'))).toBe('Most played Invented Crossing');
    expect(text(d.querySelector('.project-ident-name'))).toBe('Ghostline');
    expect(d.querySelector('.project-ident img')?.getAttribute('src')).toBe('/api/medals/5.png');
    expect(text(d.querySelector('.lb-d-pos'))).toBe('#1 Score · All time');
    expect(text(d.querySelector('.lb-d-main'))).toBe('1,667 Score');
    expect([...d.querySelectorAll('.lb-d-wl .lb-d-k')].map((k) => text(k))).toEqual(['Wins', 'Losses', 'W/L']);
    expect([...d.querySelectorAll('.lb-d-grid dt')].map((k) => text(k))).toEqual(['Kills', 'Deaths', 'K/D', 'HS %', 'Acc. %', 'Objectives', 'Games', 'Time']);
    expect(d.querySelector('a.lb-d-open')?.getAttribute('href')).toBe('/player/Ghostline');
    expect(d.querySelector('a.lb-d-open [data-glyph="cross"]')).not.toBeNull();
    root.querySelectorAll<HTMLElement>('.lb-row')[1]!.click();
    expect(text(d.querySelector('.project-ident-name'))).toBe('P5');
    expect(d.querySelector('.lb-d-still')?.classList.contains('is-ink')).toBe(true);
  });
});

describe('LCM.R13: the rail of boards and the period switch', () => {
  it('the five tab boards each with its No. 1 from /leaders, then the other ten under More, then the Clans tab', async () => {
    const root = await mount(central(60));
    const rail = root.querySelector('nav.lb-rail')!;
    expect(rail.getAttribute('aria-label')).toBe('Boards');
    const tabs = [...rail.querySelectorAll<HTMLButtonElement>('.lb-rail-tabs button')];
    expect([...rail.querySelectorAll('button')].every(r => r.classList.contains('s2u-choice'))).toBe(true);
    expect(readFileSync(resolve(here, '../src/leaderboard/leaderboard.css'), 'utf8')).not.toMatch(/clip-path|skew\(/);
    expect(tabs.map((t) => text(t.querySelector('.lb-rb-t')))).toEqual(['Score', 'Kills', 'K/D', 'HS %', 'Objectives']);
    expect(tabs.map((t) => text(t.querySelector('.lb-rb-n')))).toEqual(['01', '02', '03', '04', '05']);
    expect(text(tabs[0]!.querySelector('.lb-rb-d'))).toBe('Ghostline · 1,667');
    expect(text(tabs[3]!.querySelector('.lb-rb-d'))).toBe('Cinder · 52.0%');
    expect(tabs[0]!.getAttribute('aria-current')).toBe('true');
    expect(tabs[0]!.classList.contains('on')).toBe(true);
    const more = [...rail.querySelectorAll<HTMLButtonElement>('.lb-rail-more button')];
    expect(more.map((b) => b.dataset['by'])).toEqual(['hit', 'plants', 'defuses', 'rescues', 'assists', 'time', 'games', 'respawnKills', 'wins', 'wl']);
    expect(more.slice(-2).map((t) => text(t.querySelector('.lb-rb-t')))).toEqual(['Wins', 'W/L']);
    const clans = [...rail.querySelectorAll<HTMLButtonElement>('.lb-rail-clans button')];
    expect(clans.map((b) => [b.dataset['by'], text(b.querySelector('.lb-rb-t'))])).toEqual([['clans', 'Clans']]);
  });

  it('a rail row asks its board and keeps the keyboard on the same button', async () => {
    const c = central(60);
    const root = await mount(c);
    const kills = railRow(root, 'kills');
    kills.focus();
    kills.click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=kills&period=all&from=4&count=25'));
    await vi.waitFor(() => expect(kills.getAttribute('aria-current')).toBe('true'));
    expect(railRow(root, 'score').hasAttribute('aria-current')).toBe(false);
    expect(document.activeElement).toBe(kills);
    expect(window.location.search).toBe('?by=kills');
    railRow(root, 'defuses').click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=defuses&period=all&from=4&count=25'));
    await vi.waitFor(() => expect(text(root.querySelector('.lb-sh-title'))).toBe('Defuses'));
  });

  it('the period pill: a radio group of three; a choice asks the period', async () => {
    const c = central(60);
    const root = await mount(c);
    const group = root.querySelector('.lb-period')!;
    expect(group.getAttribute('role')).toBe('radiogroup');
    const ps = [...group.querySelectorAll<HTMLButtonElement>('button[role="radio"]')];
    expect(ps.map((p) => text(p))).toEqual(['All time', 'This week', 'Today']);
    expect(ps[0]!.getAttribute('aria-checked')).toBe('true');
    period(root, 'week').click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=score&period=week&from=4&count=25'));
    expect(c.asked).toContain('/api/ladder/leaders?period=week');
    await vi.waitFor(() => expect(period(root, 'week').getAttribute('aria-checked')).toBe('true'));
    expect(text(root.querySelector('.lb-sh-eyebrow'))).toBe('Board 01 / 16 · This week');
  });

  it('a column head asks its board (K/D, Games); the board\'s own column is marked descending', async () => {
    const c = central(60);
    const root = await mount(c);
    const mv = root.querySelector('.lb-lh [data-c="mv"]')!;
    expect(mv.getAttribute('aria-sort')).toBe('descending');
    expect(root.querySelector('.lb-lh [data-c="w"] button')).not.toBeNull();  // LATER 1798 stage 6: W asks Wins, W/L asks W/L
    expect(root.querySelector('.lb-lh [data-c="wl"] button')).not.toBeNull();
    expect(root.querySelector('.lb-lh [data-c="l"] button')).toBeNull();      // L is no board
    const kd = root.querySelector<HTMLButtonElement>('.lb-lh [data-c="kd"] button')!;
    kd.focus();
    kd.click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=kd&period=all&from=4&count=25'));
    await vi.waitFor(() => expect(text(root.querySelector('.lb-lh [data-c="mv"]'))).toBe('K/D'));
    expect(text(root.querySelector('.lb-lh [data-c="kd"]'))).toBe('Kills');      // on the K/D board its partner is Kills
    expect(document.activeElement?.closest('[data-c]')?.getAttribute('data-c')).toBe('kd');
  });
});

describe('LATER 1798 stage 6: the Wins and W/L boards and the Clans tab', () => {
  it('the Wins board: asked by=wins, its value the wins; all time says since when, in one small label', async () => {
    const c = central(60, { wl: true });
    const root = await mount(c);
    railRow(root, 'wins').click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=wins&period=all&from=4&count=25'));
    await vi.waitFor(() => expect(text(root.querySelector('.lb-lh [data-c="mv"]'))).toBe('Wins'));
    expect(text(root.querySelector('.lb-sh-title'))).toBe('Wins');
    expect(text(root.querySelector('.lb-row [data-c="mv"]'))).toBe('30');
    expect(text(root.querySelector('.lb-sh-n'))).toBe('60 ranked · page 1 of 3 · since 2026-11-03');
    expect(root.querySelector('.lb-lh [data-c="w"] button')).toBeNull();      // its own column asks nothing
    expect(window.location.search).toBe('?by=wins');
  });

  it('the W/L board: its qualifier as "25+ games"; a week says no "since"', async () => {
    const c = central(60, { wl: true });
    const root = await mountAt('?by=wl', c);
    expect(c.asked).toContain('/api/ladder/board?by=wl&period=all&from=4&count=25');
    expect(text(root.querySelector('.lb-row [data-c="mv"]'))).toBe('3.00');
    expect(text(root.querySelector('.lb-sh-n'))).toBe('60 ranked · page 1 of 3 · 25+ games · since 2026-11-03');
    period(root, 'week').click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=wl&period=week&from=4&count=25'));
    await vi.waitFor(() => expect(text(root.querySelector('.lb-sh-n'))).toBe('60 ranked · page 1 of 3 · 25+ games'));
  });

  it('the seat-boards review, item 3: the Assists board says since when assists are counted, in the same small label', async () => {
    const ASSISTS_SINCE = Date.UTC(2026, 10, 5, 12, 0);
    const c = central(60);
    const fetchJson: LeaderboardFetch = async (url) => {
      const r = await c.fetchJson(url);
      return url.startsWith('/api/ladder/board') ? { ...r, body: { ...(r.body as object), assistsSince: ASSISTS_SINCE } } : r;
    };
    const root = await mountAt('?by=assists', { fetchJson });
    expect(text(root.querySelector('.lb-sh-n'))).toBe('60 ranked · page 1 of 3 · since 2026-11-05');
    // none served: no label
    document.body.replaceChildren();
    const none = await mountAt('?by=assists', central(60));
    expect(text(none.querySelector('.lb-sh-n'))).toBe('60 ranked · page 1 of 3');
  });

  it('the seat-boards review, item 3: a weapon board says since when weapon kills are recorded; all weapons says none', async () => {
    const root = await mountAt('?by=kills&weapon=M4A1&period=week', central(60));
    expect(text(root.querySelector('.lb-sh-n'))).toBe('60 ranked · page 1 of 3 · since 2026-11-06');
    document.body.replaceChildren();
    const all = await mountAt('?by=kills', central(60));
    expect(text(all.querySelector('.lb-sh-n'))).toBe('60 ranked · page 1 of 3');
  });

  it('an empty W/L board names the qualifier', async () => {
    const root = await mountAt('?by=wl', central(0));
    expect(text(root.querySelector('.sp-state h3'))).toBe('No one has 25 games yet');
  });

  it('the Clans tab: /api/ladder/clans from No. 1 -- rank, tag, name, members, score, W, L, W/L (LATER 1894); no cards', async () => {
    const c = central(60);
    const root = await mount(c);
    railRow(root, 'clans').click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/clans?from=1&count=25'));
    await vi.waitFor(() => expect(root.querySelector('.lb-clans')).not.toBeNull());
    expect(window.location.search).toBe('?by=clans');
    expect(text(root.querySelector('.lb-sh-title'))).toBe('Clans');
    const heads = [...root.querySelectorAll('.lb-clans .lb-lh [role="columnheader"]')].map((h) => text(h));
    expect(heads).toEqual(['#', 'Tag', 'Clan', 'Members', 'Score', 'W', 'L', 'W/L']);
    const rows = [...root.querySelectorAll('.lb-clans .lb-row')];
    expect(rows).toHaveLength(25);
    expect(['pos', 'tag', 'nm', 'mb', 'mv'].map((k) => text(rows[0]!.querySelector(`[data-c="${k}"]`)))).toEqual(['1', 'NSW', 'Invented Seals', '12', '1,800']);
    expect(text(rows[1]!.querySelector('[data-c="tag"]'))).toBe('–');
    expect(root.querySelector('.lb-podium')).toBeNull();
    expect(['w', 'l', 'wl'].map((k) => text(rows[0]!.querySelector(`[data-c="${k}"]`)))).toEqual(['20', '5', '4.00']);
    expect(['w', 'l', 'wl'].map((k) => text(rows[1]!.querySelector(`[data-c="${k}"]`)))).toEqual(['–', '–', '–']);   // an older central
    expect(text(root.querySelector('.lb-sh-n'))).toBe('30 ranked · page 1 of 2');
    expect(text(root.querySelector('.lb-sh-eyebrow'))).toBe('Board 16 / 16 · All time');
    expect(period(root, 'week').disabled).toBe(false);   // LATER 1894: the Clans tab has the periods too
    expect(text(root.querySelector('.lb-count'))).toBe('1–25 of 30');
    root.querySelector<HTMLButtonElement>('.lb-pager button[aria-label="Page 2"]')!.click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/clans?from=26&count=25'));
    await vi.waitFor(() => expect(text(root.querySelector('.lb-count'))).toBe('26–30 of 30'));
    expect(window.location.search).toBe('?by=clans&from=26');
  });

  it('the Clans tab from the address; none ranked, one line', async () => {
    const c = central(60, { clans: 0 });
    const root = await mountAt('?by=clans', c);
    expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25');
    expect(text(root.querySelector('.sp-state h3'))).toBe('No clans ranked yet');
    expect(stateOf('?by=clans&period=day&from=26')).toEqual({ by: 'clans', period: 'day', from: 26, weapon: null, sort: 'score' });
    expect(stateOf('?by=clans&from=4').from).toBe(1);
    expect(queryOf({ by: 'clans', period: 'all', from: 1, weapon: null })).toBe('?by=clans');
  });
});

describe('LATER 1894: the clans\' W/L and the Clans tab\'s sorts (Score, W, W/L)', () => {
  const heads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.lb-clans .lb-lh [role="columnheader"]')];
  const head = (root: HTMLElement, c: string) => heads(root).find((h) => h.dataset['c'] === c)!;

  it('Score is marked descending; W and W/L are buttons that ask by= from No. 1 and write sort= to the address', async () => {
    const c = central(60);
    const root = await mountAt('?by=clans', c);
    expect(head(root, 'mv').getAttribute('aria-sort')).toBe('descending');
    expect(head(root, 'l').querySelector('button')).toBeNull();   // L sorts nothing, as on the players' list
    head(root, 'wl').querySelector<HTMLButtonElement>('button')!.click();
    await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25&by=wl'));
    await vi.waitFor(() => expect(head(root, 'wl').getAttribute('aria-sort')).toBe('descending'));
    expect(window.location.search).toBe('?by=clans&sort=wl');
    expect(head(root, 'mv').querySelector('button')).not.toBeNull();   // Score asks its order back
    expect(text(root.querySelector('.lb-sh-n'))).toBe('22 ranked · 10+ matches played as a clan · matches with 2+ members on one side · current members · since 2026-11-03');
    expect(text(root.querySelector('.lb-clans .lb-row [data-c="nm"]'))).toBe('Clan 30');
    expect(document.activeElement?.closest('[role="columnheader"]')?.getAttribute('data-c')).toBe('wl');   // the keyboard keeps its place
    head(root, 'w').querySelector<HTMLButtonElement>('button')!.click();
    await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25&by=wins'));
    await vi.waitFor(() => expect(window.location.search).toBe('?by=clans&sort=wins'));
    expect(text(root.querySelector('.lb-sh-n'))).toBe('30 ranked · page 1 of 2 · matches with 2+ members on one side · current members · since 2026-11-03');
  });

  it('Square is Sort on the Clans tab (Score, W, W/L, round again) and Find on every players\' board; the prompt bar says which', async () => {
    const c = central(60);
    const root = await mountAt('?by=clans', c);
    const sq = (): HTMLButtonElement => root.querySelector<HTMLButtonElement>('.lb-prompt button[data-btn="square"]')!;
    expect(sq().getAttribute('aria-label')).toBe('Sort');
    expect(text(root.querySelector('.lb-pgp--find .lb-pl'))).toBe('Sort');
    for (const want of ['by=wins', 'by=wl']) {
      sq().click();
      await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe(`/api/ladder/clans?from=1&count=25&${want}`));
    }
    sq().click();
    await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25'));
    await vi.waitFor(() => expect(window.location.search).toBe('?by=clans'));
    railRow(root, 'score').click();
    await vi.waitFor(() => expect(sq().getAttribute('aria-label')).toBe('Find'));
    expect(text(root.querySelector('.lb-pgp--find .lb-pl'))).toBe('Find');
  });

  it('a period keeps the sort; another board drops it; an empty W/L sort names its minimum', async () => {
    const c = central(60);
    const root = await mountAt('?by=clans&sort=wl&period=week', c);
    expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25&period=week&by=wl');
    expect(text(root.querySelector('.sp-state h3'))).toBe('No clan has played 10 matches as a clan yet');
    period(root, 'day').click();
    await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25&period=day&by=wl'));
    railRow(root, 'kills').click();
    await vi.waitFor(() => expect(window.location.search).toBe('?by=kills&period=day'));
    railRow(root, 'clans').click();
    await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25&period=day'));
  });

  it('review 1: an older central that ignores by= -- the page marks the order it ANSWERED (Score), not the one asked', async () => {
    const c = central(60);
    const old: LeaderboardFetch = async (url) => {
      const r = await c.fetchJson(url.replace(/&by=(wins|wl)/, ''));
      const body = r.body as Record<string, unknown>;
      if (url.includes('/api/ladder/clans')) { delete body['by']; delete body['qualifier']; delete body['winsSince']; }
      return r;
    };
    const root = await mountAt('?by=clans&sort=wins', { fetchJson: old });
    expect(head(root, 'mv').getAttribute('aria-sort')).toBe('descending');
    expect(head(root, 'w').getAttribute('aria-sort')).toBeNull();
    expect(text(root.querySelector('.lb-sh-n'))).toBe('30 ranked · page 1 of 2');
  });

  it('review 2: an empty W/L sort offers Score back from the panel', async () => {
    const c = central(60);
    const root = await mountAt('?by=clans&sort=wl&period=week', c);
    const back = root.querySelector<HTMLButtonElement>('.sp-state button')!;
    expect(text(back)).toBe('Score');
    back.click();
    await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25&period=week'));
    await vi.waitFor(() => expect(window.location.search).toBe('?by=clans&period=week'));
  });

  it('the address: sort= on the Clans tab only, wins or wl, written only when not Score', () => {
    expect(stateOf('?by=clans&sort=wins').sort).toBe('wins');
    expect(stateOf('?by=clans&sort=wl&from=26')).toEqual({ by: 'clans', period: 'all', from: 26, weapon: null, sort: 'wl' });
    for (const q of ['?by=clans&sort=kills', '?by=clans&sort=', '?by=score&sort=wins', '?sort=wl']) expect(stateOf(q).sort, q).toBe('score');
    expect(queryOf({ by: 'clans', period: 'week', from: 1, weapon: null, sort: 'wl' })).toBe('?by=clans&period=week&sort=wl');
    expect(queryOf({ by: 'clans', period: 'all', from: 1, weapon: null, sort: 'score' })).toBe('?by=clans');
    expect(queryOf({ by: 'kills', period: 'all', from: 4, weapon: null, sort: 'wins' })).toBe('?by=kills');
  });
});

describe('LATER 1894: the Clans tab over a week or a day', () => {
  it('a period asks the clans for it (period=), from No. 1, in the address; the chip "Ours"; all time back to "Game ranking"', async () => {
    const c = central(60);
    const root = await mountAt('?by=clans', c);
    expect(text(root.querySelector('.sp-chip'))).toBe('Game ranking');
    for (const p of ['week', 'day']) expect(period(root, p).disabled, p).toBe(false);
    period(root, 'week').click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/clans?from=1&count=25&period=week'));
    await vi.waitFor(() => expect(text(root.querySelector('.lb-clans .lb-row [data-c="nm"]'))).toBe('Invented Razors'));
    expect(window.location.search).toBe('?by=clans&period=week');
    expect(period(root, 'week').getAttribute('aria-checked')).toBe('true');
    expect(text(root.querySelector('.sp-chip'))).toBe('Ours');
    expect(root.querySelector('.sp-chip')!.classList.contains('is-game')).toBe(false);
    expect(text(root.querySelector('.lb-sh-eyebrow'))).toBe('Board 16 / 16 · This week');
    expect(text(root.querySelector('.lb-sh-n'))).toBe('2 ranked');
    expect(root.querySelector('.lb-clans')?.getAttribute('aria-label')).toBe('Clans, This week');
    period(root, 'all').click();
    await vi.waitFor(() => expect(text(root.querySelector('.sp-chip'))).toBe('Game ranking'));
    expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25');
  });

  it('from the address: ?by=clans&period=day asks the day; the arrow keys walk the periods on the Clans tab', async () => {
    const c = central(60);
    const root = await mountAt('?by=clans&period=day', c);
    expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25&period=day');
    expect(queryOf({ by: 'clans', period: 'day', from: 1, weapon: null })).toBe('?by=clans&period=day');
    root.querySelector('.lb-period')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await vi.waitFor(() => expect(lastAsk(c.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=1&count=25'));
  });
});

describe('LCM.R12: one small chip says whose ranking it is', () => {
  it('"Game ranking" on Score over all time; "Ours" on every other board or period', async () => {
    const root = await mount(central(60));
    expect(text(root.querySelector('.sp-chip'))).toBe('Game ranking');
    railRow(root, 'kills').click();
    await vi.waitFor(() => expect(text(root.querySelector('.sp-chip'))).toBe('Ours'));
    railRow(root, 'score').click();
    await vi.waitFor(() => expect(text(root.querySelector('.sp-chip'))).toBe('Game ranking'));
    period(root, 'day').click();
    await vi.waitFor(() => expect(text(root.querySelector('.sp-chip'))).toBe('Ours'));
  });

  // LATER 1798 2c: the clan board is the game's own CLAN RANKING (central `ladder.ts` `clanBoard`, the requests' sort
  // order 1), so its chip says so, as Score over all time does
  it('LATER 1798 2c: "Game ranking" on the Clans tab (the game\'s CLAN RANKING)', async () => {
    const root = await mountAt('?by=clans', central(60));
    await vi.waitFor(() => expect(text(root.querySelector('.sp-chip'))).toBe('Game ranking'));
    expect(root.querySelector('.sp-chip')!.classList.contains('is-game')).toBe(true);
  });

  // LATER 1894, the Codex review cx-clans item 3 (R2061 (2) (c)): the chip read only the tab, period and weapon, so all
  // time's Clans sorted by W or W/L (ours, BOARD_CLAN_WIN_LOSS_ADAPTATION) still claimed the game's CLAN RANKING. By the
  // sort central ANSWERED: Score keeps "Game ranking" (all time), W and W/L say "Ours" in every period; an older central
  // that ignores by= answers Score, and the chip says so.
  it('LATER 1894 (cx-clans 3): on the Clans tab the chip follows the answered sort -- "Ours" under W and W/L, every period', async () => {
    const chipOf = async (q: string, c: { fetchJson: LeaderboardFetch }, want: string): Promise<void> => {
      document.body.replaceChildren();
      const root = await mountAt(q, c);
      await vi.waitFor(() => expect(text(root.querySelector('.sp-chip')), q).toBe(want));
      expect(root.querySelector('.sp-chip')!.classList.contains('is-game'), q).toBe(want === 'Game ranking');
    };
    const c = central(60);
    for (const [q, want] of [
      ['?by=clans', 'Game ranking'], ['?by=clans&sort=wins', 'Ours'], ['?by=clans&sort=wl', 'Ours'],
      ['?by=clans&period=week', 'Ours'], ['?by=clans&period=week&sort=wins', 'Ours'], ['?by=clans&period=week&sort=wl', 'Ours'],
      ['?by=clans&period=day', 'Ours'], ['?by=clans&period=day&sort=wins', 'Ours'], ['?by=clans&period=day&sort=wl', 'Ours'],
    ] as const) await chipOf(q, c, want);
    const old: LeaderboardFetch = async (url) => {
      const r = await c.fetchJson(url.replace(/&by=(wins|wl)/, ''));
      const body = r.body as Record<string, unknown>;
      if (url.includes('/api/ladder/clans')) { delete body['by']; delete body['qualifier']; delete body['winsSince']; }
      return r;
    };
    await chipOf('?by=clans&sort=wins', { fetchJson: old }, 'Game ranking');   // answered Score: the game's ranking
  });
});

describe('the weapon filter on the kills board', () => {
  it('on the kills board only, read from the address, asked with weapon=, the value column the weapon\'s kills', async () => {
    const c = central(60);
    const root = await mountAt('?by=kills&weapon=M4A1&period=week', c);
    expect(c.asked).toContain('/api/ladder/weapons?period=week');
    expect(c.asked).toContain('/api/ladder/board?by=kills&period=week&from=4&count=25&weapon=M4A1');
    expect(c.asked).toContain('/api/ladder/board?by=kills&period=week&from=1&count=3&weapon=M4A1');
    const field = root.querySelector<HTMLElement>('.lb-weapon')!;
    expect(field.hidden).toBe(false);
    const select = field.querySelector('select')!;
    expect(field.querySelector(`label[for="${select.id}"]`)?.textContent).toBe('Weapon');
    expect([...select.options].map((o) => o.textContent)).toEqual(['All weapons', 'M4A1 · 1,204', 'SR-25 · 300']);
    expect(select.value).toBe('M4A1');
    expect(text(root.querySelector('.lb-lh [data-c="mv"]'))).toBe('M4A1 kills');
    expect(text(root.querySelector('.lb-row [data-c="mv"]'))).toBe('196');
    expect(text(root.querySelector('.lb-sh-title'))).toBe('Kills · M4A1');
  });

  it('All weapons drops it, another board drops it and hides the field; a period change keeps it', async () => {
    const c = central(60);
    const root = await mountAt('?by=kills&weapon=SR-25', c);
    period(root, 'week').click();
    await vi.waitFor(() => expect(window.location.search).toBe('?by=kills&period=week&weapon=SR-25'));
    const select = root.querySelector<HTMLSelectElement>('.lb-weapon select')!;
    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(window.location.search).toBe('?by=kills&period=week'));
    railRow(root, 'kd').click();
    await vi.waitFor(() => expect(window.location.search).toBe('?by=kd&period=week'));
    expect(root.querySelector<HTMLElement>('.lb-weapon')!.hidden).toBe(true);
  });

  it('an unknown weapon falls back to all weapons, says so in one line, and puts the address right', async () => {
    const c = central(60);
    const root = await mountAt('?by=kills&weapon=Nope', c);
    expect(c.asked.some((u) => u.includes('weapon=Nope'))).toBe(false);
    expect(text(root.querySelector('.lb-weapon-msg'))).toBe(LEADERBOARD_UNKNOWN_WEAPON_ADAPTATION);
    expect(window.location.search).toBe('?by=kills');
  });

  it('a failed weapons list keeps the address\'s weapon and asks its board anyway', async () => {
    const c = central(60);
    const fetchJson: LeaderboardFetch = (url) => (url.startsWith('/api/ladder/weapons') ? Promise.reject(new Error('offline')) : c.fetchJson(url));
    const root = await mountAt('?by=kills&weapon=M4A1', { fetchJson });
    expect(c.asked).toContain('/api/ladder/board?by=kills&period=all&from=4&count=25&weapon=M4A1');
    expect(text(root.querySelector('.lb-weapon-msg'))).toBe('');
    expect(root.querySelector<HTMLSelectElement>('.lb-weapon select')!.value).toBe('M4A1');
  });
});

describe('find a player', () => {
  it('jumps to the page holding the position (No. 40 -> from 29), marks the row and focuses it', async () => {
    const c = central(60, { find: { P40: 40 } });
    const root = await mount(c);
    const form = root.querySelector<HTMLFormElement>('form.lb-find')!;
    expect(form.getAttribute('role')).toBe('search');
    const input = form.querySelector('input')!;
    expect(root.querySelector(`label[for="${input.id}"]`)?.textContent).toBe('Find a player');
    input.value = 'P40';
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(rowNames(root)[0]).toBe('P29'));
    expect(c.asked).toContain('/api/ladder/find?name=P40');
    const marked = root.querySelector<HTMLElement>('.lb-row.lb-me')!;
    expect(text(marked.querySelector('.project-ident-name'))).toBe('P40');
    await vi.waitFor(() => expect(document.activeElement).toBe(marked));
    expect(marked.classList.contains('is-focus')).toBe(true);
    expect(text(root.querySelector('.lb-find-msg'))).toBe('P40 · No. 40');
  });

  it('the seat-boards review, item 5: a find whose board then fails writes no "NAME · No." line', async () => {
    const c = central(60, { find: { P40: 40 } });
    let fail = false;
    const fetchJson: LeaderboardFetch = async (url) => {
      if (url.startsWith('/api/ladder/find')) { const r = await c.fetchJson(url); fail = true; return r; }
      return fail ? Promise.reject(new Error('offline')) : c.fetchJson(url);
    };
    const root = await mount({ fetchJson });
    const form = root.querySelector<HTMLFormElement>('form.lb-find')!;
    form.querySelector('input')!.value = 'P40';
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="error"]')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 0));
    expect(text(root.querySelector('.lb-find-msg'))).toBe('');
  });

  it('a 404 says "No ranked player", with the name\'s page linked when an address reaches it', async () => {
    for (const [name, linked] of [['Nobody', true], ['..', false]] as const) {
      document.body.replaceChildren();
      const root = await mount(central(60, { find: {} }));
      const form = root.querySelector<HTMLFormElement>('form.lb-find')!;
      form.querySelector('input')!.value = name;
      form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      await vi.waitFor(() => expect(text(root.querySelector('.lb-find-msg'))).toBe('No ranked player'));
      expect(root.querySelector('a.lb-find-link')?.getAttribute('href') ?? null).toBe(linked ? '/player/Nobody' : null);
    }
  });
});

describe('the states: loading, empty, error, stale', () => {
  it('loading: a skeleton podium and rows, the lamp pulsing, one line for a reader', () => {
    const slow = leaderboardPage({ fetchJson: () => new Promise(() => {}), base: '/' });
    const body = slow.querySelector<HTMLElement>('[data-lb-state="loading"]')!;
    expect(body.querySelectorAll('.lb-skel-pod')).toHaveLength(3);
    expect(body.querySelectorAll('.lb-skel-row').length).toBeGreaterThan(5);
    expect(slow.querySelector('.lb-lamp')?.getAttribute('data-s')).toBe('loading');
    expect(text(slow.querySelector('.lb-lamp'))).toBe('Loading');
    expect(text(body.querySelector('[role="status"]'))).toBe('Loading');
  });

  it('error: one line and Retry, which asks again', async () => {
    let fail = true;
    const c = central(60);
    const fetchJson: LeaderboardFetch = (url) => (fail ? Promise.reject(new Error('offline')) : c.fetchJson(url));
    const root = leaderboardPage({ fetchJson, base: '/', now: () => NOW });
    document.body.append(root);
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="error"]')).not.toBeNull());
    const err = root.querySelector('[data-lb-state="error"] .sp-state')!;
    expect(err.getAttribute('role')).toBe('alert');
    expect(text(err.querySelector('h3'))).toBe('Board not loaded');
    expect(root.querySelector('.lb-lamp')?.getAttribute('data-s')).toBe('error');
    fail = false;
    err.querySelector<HTMLButtonElement>('button')!.click();
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
  });

  it('a failed load after a rail or period press still marks what was asked', async () => {
    let fail = false;
    const c = central(60);
    const root = await mount({ fetchJson: (url) => (fail ? Promise.reject(new Error('offline')) : c.fetchJson(url)) });
    fail = true;
    railRow(root, 'kd').click();
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="error"]')).not.toBeNull());
    expect(railRow(root, 'kd').getAttribute('aria-current')).toBe('true');
    period(root, 'week').click();
    await vi.waitFor(() => expect(period(root, 'week').getAttribute('aria-checked')).toBe('true'));
  });

  it('empty: one line; on a week or a day a way to all time', async () => {
    const root = await mount(central(0));
    expect(text(root.querySelector('.sp-state h3'))).toBe('No one ranked yet');
    expect(root.querySelectorAll('.lb-card')).toHaveLength(0);
    expect(root.querySelector('.sp-state button')).toBeNull();
    document.body.replaceChildren();
    const c = central(0);
    const week = await mountAt('?period=week', c);
    week.querySelector<HTMLButtonElement>('.sp-state button')!.click();
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=score&period=all&from=4&count=25'));
  });

  it('the lamp: "Updated" with the answer\'s age; stale past the threshold, with a one-line chip of the data\'s age', async () => {
    const root = await mount(central(60));
    const lamp = root.querySelector('.lb-lamp')!;
    expect(lamp.getAttribute('role')).toBe('status');
    expect(lamp.getAttribute('data-s')).toBe('ready');
    expect(text(lamp)).toBe('Updated 2 min ago');
    expect(root.querySelector('.lb-stale')).toBeNull();
    document.body.replaceChildren();
    expect(LEADERBOARD_STALE_AFTER_ADAPTATION).toBe(15 * 60_000);
    const old = await mount(central(60), { now: () => AT + 47 * 60_000 });
    expect(old.querySelector('.lb-lamp')?.getAttribute('data-s')).toBe('stale');
    expect(text(old.querySelector('.lb-lamp'))).toBe('Stale · 47 min ago');
    expect(text(old.querySelector('.lb-stale .lb-stale-t'))).toBe('As of 47 min ago');
  });

  it('the seat-boards review, item 4: a 60 s tick ages the lamp and turns it stale; dispose clears the tick', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let t = NOW;
      let calls = 0;
      const host = document.createElement('div');
      document.body.append(host);
      const m = mountLeaderboard(host, { fetchJson: central(60).fetchJson, base: '/', now: () => { calls++; return t; } });
      await vi.waitFor(() => expect(m.root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
      const lamp = m.root.querySelector('.lb-lamp')!;
      expect(text(lamp)).toBe('Updated 2 min ago');
      t = AT + 5 * 60_000;
      vi.advanceTimersByTime(60_000);
      expect(text(lamp)).toBe('Updated 5 min ago');
      expect(lamp.getAttribute('data-s')).toBe('ready');
      expect(m.root.querySelector('.lb-stale')).toBeNull();
      t = AT + 20 * 60_000;
      vi.advanceTimersByTime(60_000);
      expect(lamp.getAttribute('data-s')).toBe('stale');
      expect(text(lamp)).toBe('Stale · 20 min ago');
      expect(text(m.root.querySelector('.lb-stale .lb-stale-t'))).toBe('As of 20 min ago');
      m.dispose();
      expect(vi.getTimerCount()).toBe(0);
      const n = calls;
      vi.advanceTimersByTime(5 * 60_000);
      expect(calls).toBe(n);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('LATER 1895: the lamp tick starts at the first ready answer', () => {
  it('no interval before the first answer; one after it (and after more answers); none after dispose', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const c = central(60);
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      const host = document.createElement('div');
      document.body.append(host);
      const m = mountLeaderboard(host, { fetchJson: async (url) => { await gate; return c.fetchJson(url); }, base: '/', now: () => NOW });
      await new Promise((r) => setTimeout(r, 0));
      expect(m.root.querySelector('[data-lb-state="loading"]')).not.toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      release();
      await vi.waitFor(() => expect(m.root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
      expect(vi.getTimerCount()).toBe(1);
      railRow(m.root, 'kills').click();
      await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=kills&period=all&from=4&count=25'));
      await vi.waitFor(() => expect(text(m.root.querySelector('.lb-sh-title'))).toBe('Kills'));
      await vi.waitFor(() => expect(m.root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
      expect(vi.getTimerCount()).toBe(1);
      m.dispose();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a page whose first answer fails starts no tick until one comes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let fail = true;
      const c = central(60);
      const host = document.createElement('div');
      document.body.append(host);
      const m = mountLeaderboard(host, { fetchJson: (url) => (fail ? Promise.reject(new Error('offline')) : c.fetchJson(url)), base: '/', now: () => NOW });
      await vi.waitFor(() => expect(m.root.querySelector('[data-lb-state="error"]')).not.toBeNull());
      expect(vi.getTimerCount()).toBe(0);
      fail = false;
      m.root.querySelector<HTMLButtonElement>('[data-lb-state="error"] .sp-state button')!.click();
      await vi.waitFor(() => expect(m.root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
      expect(vi.getTimerCount()).toBe(1);
      m.dispose();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the address and Back / Forward', () => {
  it('read at the start, written on a board and a page', async () => {
    const c = central(60);
    const root = await mountAt('?by=kills&period=week&from=29', c);
    expect(c.asked).toContain('/api/ladder/board?by=kills&period=week&from=29&count=25');
    railRow(root, 'kd').click();
    await vi.waitFor(() => expect(window.location.search).toBe('?by=kd&period=week'));
  });

  // LATER 1892: a bookmarked page that emptied -- a page answer with no rows over a board that has some
  it('LATER 1892: from= past the board\'s total goes to its last page, in place, saying nothing', async () => {
    const c = central(60);
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    try {
      const root = await mountAt('?from=104', c);
      await vi.waitFor(() => expect(rowNames(root)[0]).toBe('P54'));
      expect(c.asked).toContain('/api/ladder/board?by=score&period=all&from=104&count=25');
      expect(lastAsk(c.asked, '/api/ladder/board')).toBe('/api/ladder/board?by=score&period=all&from=54&count=25');
      expect(window.location.search).toBe('?from=54');
      expect(push).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalledWith(null, '', '/leaderboard?from=54');
      expect(root.querySelector('.lb-pager')).not.toBeNull();
      expect(text(root.querySelector('.lb-weapon-msg'))).toBe('');
      expect(text(root.querySelector('.lb-find-msg'))).toBe('');
      // a board the cards hold whole: back to the first page (the cards and the one line)
      document.body.replaceChildren();
      const small = await mountAt('?by=kills&from=29', central(3));
      await vi.waitFor(() => expect(small.querySelectorAll('.lb-card')).toHaveLength(3));
      expect(window.location.search).toBe('?by=kills');
      // the Clans tab the same: its last page from No. 26
      document.body.replaceChildren();
      const cc = central(60);
      const clans = await mountAt('?by=clans&from=76', cc);
      await vi.waitFor(() => expect(text(clans.querySelector('.lb-count'))).toBe('26–30 of 30'));
      expect(lastAsk(cc.asked, '/api/ladder/clans')).toBe('/api/ladder/clans?from=26&count=25');
      expect(window.location.search).toBe('?by=clans&from=26');
    } finally {
      replace.mockRestore();
      push.mockRestore();
    }
  });

  it('LATER 1892 (review): a total that shrinks while paging still lands on a last page, and stops', async () => {
    const big = central(60);
    const small = central(30);
    const asked: string[] = [];
    let pages = 0;
    const fetchJson: LeaderboardFetch = async (url) => {
      asked.push(url);
      if (url.startsWith('/api/ladder/board?by=score') && url.includes('count=25')) return (++pages === 1 ? big : small).fetchJson(url);
      return big.fetchJson(url);
    };
    const root = await mountAt('?from=104', { fetchJson });
    await vi.waitFor(() => expect(rowNames(root)[0]).toBe('P29'));
    expect(window.location.search).toBe('?from=29');
    const pageAsks = asked.filter((u) => u.startsWith('/api/ladder/board?by=score') && u.includes('count=25'));
    expect(pageAsks.map((u) => /from=(\d+)/.exec(u)![1])).toEqual(['104', '54', '29']);
  });

  it("LATER 1894 (review): the pad's Triangle on the Clans tab asks this week's clans", async () => {
    const frames: FrameRequestCallback[] = [];
    const listeners: Record<string, EventListener[]> = {};
    const pad = { connected: true, buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
    const list: (typeof pad)[] = [];
    const pads = {
      get: () => list,
      raf: (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; },
      caf: () => {},
      target: {
        addEventListener: (t: string, h: EventListener) => { (listeners[t] ??= []).push(h); },
        removeEventListener: (t: string, h: EventListener) => { listeners[t] = (listeners[t] ?? []).filter((x) => x !== h); },
      },
    };
    const c = central(60);
    await mountAt('?by=clans', c, { pads } as LeaderboardDeps);
    list.push(pad);
    for (const h of listeners['gamepadconnected'] ?? []) h(new Event('gamepadconnected'));
    pad.buttons[3]!.pressed = true;                            // Triangle: the next period
    frames.shift()?.(0);
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/clans?from=1&count=25&period=week'));
    expect(window.location.search).toBe('?by=clans&period=week');
  });

  it('LATER 1892: an empty board (total 0) stays where it is', async () => {
    const c = central(0);
    const root = await mountAt('?from=29', c);
    expect(text(root.querySelector('.sp-state h3'))).toBe('No one ranked yet');
    expect(c.asked.filter((u) => u.startsWith('/api/ladder/board?by=score&period=all&from=')).every((u) => u.includes('from=29'))).toBe(true);
  });

  it('popstate reads the address again', async () => {
    const c = central(60);
    await mount(c);
    window.history.pushState(null, '', '/leaderboard?by=hit');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(c.asked).toContain('/api/ladder/board?by=hit&period=all&from=4&count=25'));
  });
});

describe('names, boards off the tabs, stills', () => {
  it('a hostile name and clan tag are text in a card, a row and the detail card', async () => {
    const evil = '<b>Ev&l"\'</b>';
    const c = central(60);
    const fetchJson: LeaderboardFetch = async (url) => {
      const r = await c.fetchJson(url);
      const body = JSON.parse(JSON.stringify(r.body)) as { top3?: Row[]; rows?: Row[] };
      if (body.top3) body.top3[0] = { ...body.top3[0]!, name: evil, clan: '<i>&"' };
      if (body.rows && body.rows[0]?.pos === 4) body.rows[0] = { ...body.rows[0], name: evil, clan: '<i>&"' };
      return { status: r.status, body };
    };
    const root = await mount({ fetchJson });
    for (const el of [root.querySelector('.lb-card')!, root.querySelector('.lb-row')!, root.querySelector('.lb-detail')!]) {
      expect(text(el.querySelector('.project-ident-name'))).toBe(evil);
      expect(el.querySelector('.project-ident-name b, .project-ident-tag i')).toBeNull();
    }
    expect(root.querySelector('.lb-row a.project-ident-name')?.getAttribute('href')).toBe(`/player/${encodeURIComponent(evil)}`);
  });

  it('a non-Score board\'s cards are its own Nos. 1-3, on the board\'s topMap, else the one /leaders names, else ink', async () => {
    const c = central(60);
    const fetchJson: LeaderboardFetch = async (url) => {
      if (url === boardUrl('kills', 'all', 1, 3)) {
        const b = board('kills', 'all', 1, 3, 60, ['Zed', 'Ghostline', 'Cinder']);
        b.rows[0] = { ...b.rows[0]!, topMap: 'MP51', topMapName: 'Invented Fort' };
        return { status: 200, body: b };
      }
      return c.fetchJson(url);
    };
    const root = await mountAt('?by=kills', { fetchJson });
    const cards = [...root.querySelectorAll<HTMLElement>('.lb-card')];
    expect(cards.map((k) => text(k.querySelector('.project-ident-name')))).toEqual(['Zed', 'Ghostline', 'Cinder']);
    expect(cards[0]!.querySelector<HTMLElement>('.lb-card-img')?.style.backgroundImage).toContain('/api/maps/MP51/still.png');
    expect(cards[1]!.querySelector<HTMLElement>('.lb-card-img')?.style.backgroundImage).toContain('/api/maps/MP72/still.png');
    expect(cards[2]!.querySelector('.lb-card-img')).toBeNull();
  });

  it('DAY-STILLS: a Day top map shows the Day still', async () => {
    const c = central(60);
    const fetchJson: LeaderboardFetch = async (url) => {
      const a = await c.fetchJson(url);
      if (!url.includes('/leaders')) return a;
      const body = a.body as ReturnType<typeof LEADERS>;
      return { ...a, body: { ...body, top3: [{ ...body.top3[0]!, topMap: 'MP5', topMapName: 'Abandoned (Day)', topMapVariant: 'day' }, body.top3[1], body.top3[2]] } };
    };
    const root = await mount({ fetchJson });
    expect(root.querySelector<HTMLElement>('.lb-card--first .lb-card-img')?.style.backgroundImage).toContain('/api/maps/MP5/day/still.png');
  });
});

describe('mount and dispose', () => {
  it('dispose takes the page down and drops its keyboard listener', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const c = central(60);
    const m = mountLeaderboard(host, { fetchJson: c.fetchJson, base: '/', now: () => NOW });
    await vi.waitFor(() => expect(m.root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
    m.dispose();
    const n = c.asked.length;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(c.asked.length).toBe(n);
    expect(host.childElementCount).toBe(0);
  });
});
