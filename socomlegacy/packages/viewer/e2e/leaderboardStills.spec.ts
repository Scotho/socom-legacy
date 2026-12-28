import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import type { BoardAnswer, BoardBy, BoardRow, ClanRow, ClansAnswer, LeadersAnswer, WeaponsAnswer } from '../src/leaderboard/api';
import type { MatchPageData } from '../src/matchPage';
import type { PlayerCareer, PlayerMatchRow } from '../src/playerPage';
import { megaMock9Match } from './megaMock9Fixture';

/**
 * **LATER 1798 stage 7: the stats pages' STILLS for the owner to judge** (product track, OT.R53; a capture kit, a browser
 * adaptation: it drives the pages and changes nothing the game does). Not pixel assertions: each test opens one page in
 * one state at one width, checks the page reached that state (its `data-*` state attribute and a landmark of it, so a
 * broken page fails rather than shoots), and writes the whole page as `<page>-<state>-<width>.png`.
 *
 * The pages: `/leaderboard` (`../src/leaderboard/leaderboardPage.ts`), `/player/<name>` (`../src/playerPage.ts`) and
 * `/match/<id>` (`../src/matchPage.ts`; the dev server rewrites the last two to their documents, `vite.config.ts`
 * `statsDocumentFor`). Every `/api/*` read is answered here by `page.route` from the inline fixtures below -- invented
 * callsigns and clans only, no real player, no live data, no game data (the match is MEGA-MOCK 9's staged one,
 * `./megaMock9Fixture.ts`); `/api/medals/*.png` and `/api/maps/*\/still.png` answer 404, so the fallbacks show.
 *
 * The states: ready; loading (the page's main read held, never answered while the still is taken); empty; error (500);
 * stale -- the board's `at` three hours old, and the match page's live match whose next read (one poll later, the
 * page's clock run forward) answers 500. The player page has no stale state (its routes carry no `at` and it does not
 * poll), so it is shot `missing` (404) instead; the match page is shot `missing` too. And the board's Clans tab
 * (`?by=clans`) and the Kills board with a weapon chosen (`?by=kills&weapon=M4A1`).
 *
 * Widths: 390x844 (phone) and 1440x900 (desktop); reduced motion (the config's `reducedMotion`), animations disabled in
 * the shot. Runs only under `../playwright.leaderboard.config.ts` (it sets `S2U_LB_STILLS`); the stills land flat in
 * `<outputDir>/stills/` (`socomlegacy/logs/leaderboard-stills/stills/`). From `socomlegacy/`, on a box with the slot:
 *   node node_modules/@playwright/test/cli.js test -c packages/viewer/playwright.leaderboard.config.ts
 */
test.skip(!process.env['S2U_LB_STILLS'], 'the leaderboard stills run on request: -c packages/viewer/playwright.leaderboard.config.ts');
test.use({ reducedMotion: 'reduce' });

const SIZES = { 390: { width: 390, height: 844 }, 1440: { width: 1440, height: 900 } } as const;
type Width = keyof typeof SIZES;
const WIDTHS: readonly Width[] = [390, 1440];

const MIN = 60_000;
const PLAYER = 'NightHeron';
const MATCH_ID = '7-2-1763083800000';

// ---- fixtures (invented) ----------------------------------------------------------------------------------------------

const CALLSIGNS = [
  'NightHeron', 'Copperjack', 'Lowtide', 'Marsh Fox', 'Ironwren', 'Duskrunner', 'Pale Comet', 'Graniteowl', 'Sablewolf',
  'Quietcrane', 'Redfern', 'Tinlark', 'Hollowpine', 'Emberfinch', 'Slatebird', 'Northgale', 'Cinderbuck', 'Mossback',
  'Brightkite', 'Ashgrove', 'Stormlily', 'Bramblecat', 'Driftmoth', 'Coldharbor', 'Wickerjay', 'Ravenmoor', 'Saltmarsh',
  'Thistledown', 'Gullwing', 'Kestrelhart', 'Oakshade', 'Foxglover', 'Shalefin', 'Larkspurr', 'Pinecrest', 'Fernhollow',
  'Stonewhistle', 'Hazelbolt', 'Tundrafox', 'Willowgrit',
] as const;
const CLANS: readonly (readonly [tag: string, name: string])[] = [
  ['OWL', 'Night Owls'], ['TDE', 'Tide Breakers'], ['FERN', 'Fernwatch'], ['GRT', 'Granite Guild'], ['KST', 'Kestrel Co.'],
  ['ASH', 'Ash Lantern'], ['MOS', 'Moss Hollow'], ['SLT', 'Salt Company'],
];
const WEAPONS = [['M4A1', 412], ['AK-47', 377], ['M14', 205], ['SR-25', 133], ['M16A2', 98]] as const;
const TOTAL = CALLSIGNS.length;

/** One board row at a position: values falling with the position, so every column reads plausibly. */
function row(pos: number, weapon: string | null): BoardRow {
  const i = pos - 1;
  const games = 120 - 2 * i;
  const kills = 2400 - 50 * i;
  const deaths = 1300 - 12 * i;
  const wins = 70 - i;
  const losses = games - wins;
  const clan = i % 3 === 2 ? null : CLANS[i % CLANS.length]![0];
  return {
    pos, name: CALLSIGNS[i]!, clan, medal: (i % 6) + 1,
    score: 24_000 - 480 * i, kills, deaths, kd: Math.round((100 * kills) / deaths) / 100, hsPct: 38 - (i % 9), hitPct: 31 - (i % 7),
    plants: 60 - i, defuses: 45 - i, rescues: 12 + (i % 5), objectives: 117 - 2 * i, assists: 300 - 5 * i, assistGames: games,
    timeSec: 360_000 - 6_000 * i, games, respawnKills: 800 - 15 * i, roundsWon: 3 * wins, roundsLost: 3 * losses,
    wins, losses, wl: Math.round((100 * wins) / losses) / 100, topWeapon: WEAPONS[i % WEAPONS.length]![0],
    ...(pos <= 3 ? { topMap: 'MP2', topMapName: 'Frostfire' } : {}),
    ...(weapon !== null ? { weaponKills: 412 - 9 * i, weaponHeadShots: 140 - 3 * i } : {}),
  };
}

function boardAnswer(url: URL, at: number, empty: boolean): BoardAnswer {
  const q = url.searchParams;
  const by = (q.get('by') ?? 'score') as BoardBy;
  const period = (q.get('period') ?? 'all') as BoardAnswer['period'];
  const from = Number(q.get('from') ?? 1);
  const count = Number(q.get('count') ?? 25);
  const weapon = q.get('weapon');
  const total = empty ? 0 : TOTAL;
  const rows: BoardRow[] = [];
  for (let pos = from; pos < from + count && pos <= total; pos++) rows.push(row(pos, weapon));
  return {
    by, period, total, from, qualifier: by === 'kd' || by === 'hs' ? 100 : by === 'wl' ? 25 : null, assistsSince: null, rows, at,
    ...(weapon !== null ? { weapon, weaponSince: Date.UTC(2026, 9, 1) } : {}), winsSince: Date.UTC(2026, 9, 1),
  };
}

function leadersAnswer(at: number, empty: boolean): LeadersAnswer {
  const first = empty ? null : row(1, null);
  return {
    period: 'all', qualifier: 100, at,
    boards: { score: first, kills: empty ? null : row(2, null), kd: empty ? null : row(3, null), hs: first, objectives: empty ? null : row(5, null) },
    top3: empty ? [] : [1, 2, 3].map((p) => ({ ...row(p, null), topMap: 'MP2', topMapName: 'Frostfire' })),
  };
}

function weaponsAnswer(at: number, empty: boolean): WeaponsAnswer {
  return { period: 'all', at, weaponSince: Date.UTC(2026, 9, 1), weapons: empty ? [] : WEAPONS.map(([weapon, kills]) => ({ weapon, kills })) };
}

function clansAnswer(url: URL, empty: boolean): ClansAnswer {
  const from = Number(url.searchParams.get('from') ?? 1);
  const count = Number(url.searchParams.get('count') ?? 25);
  // LATER 1894: each clan's W/L (central's BOARD_CLAN_WIN_LOSS_ADAPTATION) and by=wins|wl re-ranked as central's rankClans
  const own: ClanRow[] = empty ? [] : CLANS.map(([tag, name], i) => {
    const wins = [41, 18, 33, 12, 27, 9, 6, 3][i]!;
    const losses = [12, 15, 9, 14, 6, 9, 3, 2][i]!;
    return { pos: i + 1, tag, name, members: 14 - i, score: 96_000 - 9_500 * i, wins, losses, wl: losses === 0 ? wins : Math.round((wins * 100) / losses) / 100, games: wins + losses + (i % 3) };
  });
  const by = url.searchParams.get('by') ?? 'score';
  const all = by === 'wins' || by === 'wl'
    ? own.filter((r) => by !== 'wl' || r.games! >= 10).sort((a, b) => b[by]! - a[by]!).map((r, i) => ({ ...r, pos: i + 1 })) : own;
  return { by: by as ClansAnswer['by'], total: all.length, from, count, qualifier: by === 'wl' ? 10 : null, winsSince: Date.UTC(2026, 10, 3, 9),
    rows: all.filter((r) => r.pos >= from && r.pos < from + count) };
}

function career(empty: boolean): PlayerCareer {
  if (empty) {
    return { name: PLAYER, kills: 0, respawnKills: 0, plants: 0, defuses: 0, rescues: 0, timePlayed: 0, hitPct: 0, kd: 0, hsPct: 0,
      timePlayedText: '0m', deaths: 0, games: 0, rating: 0, clanTag: '', ladder: null };
  }
  const r = row(1, null);
  return {
    name: PLAYER, kills: r.kills, respawnKills: r.respawnKills, plants: r.plants, defuses: r.defuses, rescues: r.rescues, timePlayed: r.timeSec,
    hitPct: r.hitPct, kd: r.kd, hsPct: r.hsPct, timePlayedText: '100h 0m', deaths: r.deaths, games: r.games, rating: r.score, clanTag: 'OWL',
    ladder: { position: 1, total: TOTAL, rating: r.score, medal: 1 }, wins: r.wins, losses: r.losses, wl: r.wl,
  };
}

function playerMatches(empty: boolean): { matches: PlayerMatchRow[] } {
  if (empty) return { matches: [] };
  const base = Date.UTC(2026, 10, 20, 19, 0);
  return {
    matches: [0, 1, 2, 3, 4, 5].map((i) => ({
      match: { id: `7-2-${base - i * 86_400_000}`, map: i % 2 === 0 ? 'MP2' : null, mapName: i % 2 === 0 ? 'Frostfire' : null, mode: 'DEMOLITION',
        startedAt: base - i * 86_400_000, endedAt: base - i * 86_400_000 + 19 * MIN, counted: i !== 4, assistsTracked: i < 3 },
      player: { kills: 14 - i, deaths: 6 + (i % 3), score: 150 - 10 * i, roundsWon: i % 2 === 0 ? 3 : 2, roundsLost: i % 2 === 0 ? 2 : 3, assists: 3 - (i % 3) },
    })),
  };
}

/** The match's answers: MEGA-MOCK 9's staged match; empty -- the header and no seat, round or event; live -- under way. */
function matchAnswer(kind: 'ready' | 'empty' | 'live'): MatchPageData {
  const m = megaMock9Match(MATCH_ID);
  if (kind === 'ready') return m;
  if (kind === 'live') return { ...m, match: { ...m.match, live: true, endedAt: null, ended: null, counted: false, startedAt: Date.now() - 12 * MIN } };
  return {
    ...m, players: [], rounds: [], events: [],
    awards: { mvp: null, topFragger: null, sharpshooter: null, mostAssists: null, firstBlood: null, bestRound: null },
  };
}

// ---- the routes -------------------------------------------------------------------------------------------------------

type State = 'ready' | 'loading' | 'empty' | 'error' | 'stale' | 'missing';
const json = (route: Route, body: unknown, status = 200): Promise<void> =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Holds a read until the test ends (the loading state), then lets it go unanswered. */
function holder(): { hold: (route: Route) => Promise<void>; release: () => void } {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return { hold: async (route) => { await gate; await route.abort().catch(() => {}); }, release };
}

/** Every `/api/*` read of the three pages, answered for `state`; anything not named here a 404 (medals, stills, the rest). */
async function routeApi(page: Page, state: State, hold: (route: Route) => Promise<void>): Promise<void> {
  let matchReads = 0;
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const now = Date.now();
    const at = state === 'stale' ? now - 3 * 60 * MIN : now - MIN;
    const empty = state === 'empty';
    // the board's routes
    if (path.startsWith('/api/ladder/')) {
      if (state === 'loading' && (path === '/api/ladder/board' || path === '/api/ladder/clans')) return hold(route);
      if (state === 'error') return json(route, { error: 'internal' }, 500);
      if (path === '/api/ladder/board') return json(route, boardAnswer(url, at, empty));
      if (path === '/api/ladder/leaders') return json(route, leadersAnswer(at, empty));
      if (path === '/api/ladder/weapons') return json(route, weaponsAnswer(at, empty));
      if (path === '/api/ladder/clans') return json(route, clansAnswer(url, empty));
      if (path === '/api/ladder/find') return json(route, { error: 'not found' }, 404);
      return route.fulfill({ status: 404, body: '' });
    }
    // the player page's four routes
    const p = `/api/stats/player/${encodeURIComponent(PLAYER)}`;
    if (path === p) {
      if (state === 'loading') return hold(route);
      if (state === 'error') return json(route, { error: 'internal' }, 500);
      if (state === 'missing') return json(route, { error: 'not found' }, 404);
      return json(route, career(empty));
    }
    if (path === `${p}/matches`) return json(route, playerMatches(empty));
    if (path === `${p}/weapons`) return json(route, { weapons: empty ? [] : WEAPONS.map(([weapon, kills]) => ({ weapon, kills })) });
    if (path === `${p}/maps`) return json(route, { maps: empty ? [] : [{ map: 'MP2', mapName: 'Frostfire', matches: 61 }, { map: 'MP5', mapName: null, matches: 37 }] });
    // the match page's one route
    if (path === `/api/stats/match/${MATCH_ID}`) {
      matchReads++;
      if (state === 'loading') return hold(route);
      if (state === 'error') return json(route, { error: 'internal' }, 500);
      if (state === 'missing') return json(route, { error: 'not found' }, 404);
      if (state === 'stale') return matchReads === 1 ? json(route, matchAnswer('live')) : json(route, { error: 'internal' }, 500);
      return json(route, matchAnswer(empty ? 'empty' : 'ready'));
    }
    // medals, map stills and anything else: 404, so the pages' fallbacks show
    return route.fulfill({ status: 404, body: '' });
  });
}

// ---- the shot ---------------------------------------------------------------------------------------------------------

async function shoot(page: Page, info: TestInfo, name: string, settle: boolean): Promise<void> {
  const dir = join(info.project.outputDir, 'stills');
  mkdirSync(dir, { recursive: true });
  if (settle) await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.mouse.move(0, 0);                              // no hover lit on a still
  const path = join(dir, `${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: 'disabled', caret: 'hide' });
  await info.attach(name, { path, contentType: 'image/png' });
}

/** Opens `url` at `width` with the routes for `state`, runs `reach` (the state's checks), shoots `name`. */
async function still(page: Page, info: TestInfo, o: { url: string; width: Width; state: State; name: string; reach: (page: Page) => Promise<void>; before?: (page: Page) => Promise<void> }): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const { hold, release } = holder();
  try {
    await page.setViewportSize(SIZES[o.width]);
    await routeApi(page, o.state, hold);
    if (o.before) await o.before(page);
    await page.goto(o.url);
    await o.reach(page);
    await shoot(page, info, `${o.name}-${o.width}`, o.state !== 'loading');
  } finally {
    release();
  }
  expect(errors, 'no page error').toEqual([]);
}

/** Each pill of the way back (Play, Leaderboard) takes a click over its whole body: nothing of the title lies over it. */
async function pillsClear(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const covered = await page.locator('.sp-top .sp-home').evaluateAll((pills) => pills.flatMap((pill) => {
    const r = pill.getBoundingClientRect();
    const at = [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.1], [0.5, 0.9]] as const;
    return at.filter(([x, y]) => !pill.contains(document.elementFromPoint(r.left + x * r.width, r.top + y * r.height)))
      .map(([x, y]) => `${pill.textContent} at ${x}, ${y}`);
  }));
  expect(covered, 'the pill is covered').toEqual([]);
  expect(await page.locator('.sp-top .sp-home').count()).toBeGreaterThan(0);
}

// ---- /leaderboard -----------------------------------------------------------------------------------------------------

const LB = '.lb.sp[data-page="leaderboard"]';
const lbBody = (page: Page, s: 'ready' | 'error') => page.locator(`${LB} .lb-body[data-lb-state="${s}"]`);
const lamp = (page: Page, s: string) => page.locator(`${LB} .lb-lamp[data-s="${s}"]`);

const LB_CASES: readonly { state: State; name: string; url: string; reach: (page: Page) => Promise<void> }[] = [
  { state: 'ready', name: 'lb-ready', url: '/leaderboard', reach: async (page) => {
    await expect(lbBody(page, 'ready')).toBeVisible();
    await expect(lamp(page, 'ready')).toBeVisible();
    await expect(page.locator(`${LB} .lb-podium`)).toBeVisible();
    await expect(page.locator(`${LB} .lb-pager`)).toBeVisible();
    await pillsClear(page);
  } },
  { state: 'loading', name: 'lb-loading', url: '/leaderboard', reach: async (page) => {
    await expect(lamp(page, 'loading')).toBeVisible();
    await expect(page.locator(`${LB} .lb-skel-rows`)).toBeVisible();
  } },
  { state: 'empty', name: 'lb-empty', url: '/leaderboard', reach: async (page) => {
    await expect(lbBody(page, 'ready')).toBeVisible();
    await expect(page.locator(`${LB} .sp-state--empty`)).toContainText('No one ranked yet');
  } },
  { state: 'error', name: 'lb-error', url: '/leaderboard', reach: async (page) => {
    await expect(lbBody(page, 'error')).toBeVisible();
    await expect(lamp(page, 'error')).toBeVisible();
    await expect(page.locator(`${LB} .sp-state--error`)).toContainText('Board not loaded');
  } },
  { state: 'stale', name: 'lb-stale', url: '/leaderboard', reach: async (page) => {
    await expect(lbBody(page, 'ready')).toBeVisible();
    await expect(lamp(page, 'stale')).toBeVisible();
    await expect(page.locator(`${LB} .lb-stale`)).toBeVisible();
  } },
  { state: 'ready', name: 'lb-clans', url: '/leaderboard?by=clans', reach: async (page) => {
    await expect(lbBody(page, 'ready')).toBeVisible();
    await expect(page.locator(`${LB} .lb-rb[data-by="clans"][aria-current="true"]`)).toHaveCount(1);
    await expect(page.locator('#lb-board-title')).toContainText('Clans');
    await expect(page.locator(`${LB} .lb-body`)).toContainText('Night Owls');
  } },
  // LATER 1894: the Clans tab sorted by W/L -- its W/L head marked, the minimum, what counts and "current members" in the head line
  { state: 'ready', name: 'lb-clans-wl', url: '/leaderboard?by=clans&sort=wl', reach: async (page) => {
    await expect(lbBody(page, 'ready')).toBeVisible();
    await expect(page.locator(`${LB} .lb-clans .lb-lh [data-c="wl"][aria-sort="descending"]`)).toHaveCount(1);
    await expect(page.locator(`${LB} .lb-sh-n`)).toContainText('10+ matches played as a clan');
    await expect(page.locator(`${LB} .lb-sh-n`)).toContainText('matches with 2+ members on one side');
    await expect(page.locator(`${LB} .lb-clans .lb-row`).first()).toContainText('Kestrel Co.');
  } },
  { state: 'ready', name: 'lb-kills-weapon', url: '/leaderboard?by=kills&weapon=M4A1', reach: async (page) => {
    await expect(lbBody(page, 'ready')).toBeVisible();
    await expect(page.locator(`${LB} .lb-rb[data-by="kills"][aria-current="true"]`)).toHaveCount(1);
    await expect(page.locator('#lb-board-title')).toContainText('M4A1');
    await expect(page.locator('#lb-weapon-name')).toHaveValue('M4A1');
  } },
];

// ---- /player/<name> ---------------------------------------------------------------------------------------------------

const PL = (s: string): string => `.sp[data-page="player"][data-state="${s}"]`;
const PLAYER_URL = `/player/${encodeURIComponent(PLAYER)}`;
const PLAYER_CASES: readonly { state: State; reach: (page: Page) => Promise<void> }[] = [
  { state: 'ready', reach: async (page) => {
    await expect(page.locator(PL('ready'))).toBeVisible();
    await expect(page.locator('h1')).toContainText(PLAYER);
    await expect(page.locator('[data-loading]')).toHaveCount(0);
    await expect(page.locator('.sp-matches .sp-list li')).toHaveCount(6);
  } },
  { state: 'loading', reach: async (page) => {
    await expect(page.locator(PL('loading'))).toBeVisible();
    await expect(page.locator('.sp-load')).toBeVisible();
  } },
  { state: 'empty', reach: async (page) => {
    await expect(page.locator(PL('ready'))).toBeVisible();
    await expect(page.locator('[data-loading]')).toHaveCount(0);
    await expect(page.locator('.sp-none')).toHaveCount(3);
  } },
  { state: 'error', reach: async (page) => {
    await expect(page.locator(PL('error'))).toBeVisible();
    await expect(page.locator('.sp-state--error')).toContainText('Stats did not load');
  } },
  { state: 'missing', reach: async (page) => {
    await expect(page.locator(PL('missing'))).toBeVisible();
    await expect(page.locator('h1')).toContainText('No player by that name');
  } },
];

// ---- /match/<id> ------------------------------------------------------------------------------------------------------

const MA = (s: string): string => `.sp[data-page="match"][data-state="${s}"]`;
const MATCH_URL = `/match/${MATCH_ID}`;
const MATCH_CASES: readonly { state: State; reach: (page: Page) => Promise<void>; before?: (page: Page) => Promise<void> }[] = [
  { state: 'ready', reach: async (page) => {
    await expect(page.locator(MA('ready'))).toBeVisible();
    await expect(page.locator('[role="tablist"]')).toHaveCount(1);
  } },
  { state: 'loading', reach: async (page) => {
    await expect(page.locator(MA('loading'))).toBeVisible();
    await expect(page.locator('.sp-load')).toBeVisible();
  } },
  { state: 'empty', reach: async (page) => {
    await expect(page.locator(MA('ready'))).toBeVisible();
    await expect(page.locator('h1')).toBeVisible();
  } },
  { state: 'error', reach: async (page) => {
    await expect(page.locator(MA('error'))).toBeVisible();
    await expect(page.locator('.sp-state--error')).toContainText('Match did not load');
  } },
  {
    state: 'stale',
    // the page's clock, so one poll (MATCH_PAGE_POLL_MS_ADAPTATION, 15 s) can be run forward: its read answers 500
    before: async (page) => { await page.clock.install({ time: new Date() }); },
    reach: async (page) => {
      await expect(page.locator(MA('ready'))).toBeVisible();
      await expect(page.locator('.sp-updated')).toContainText('Updated');
      await page.clock.runFor(16_000);
      await expect(page.locator('.sp-updated')).toContainText('Could not update');
    },
  },
  { state: 'missing', reach: async (page) => {
    await expect(page.locator(MA('missing'))).toBeVisible();
    await expect(page.locator('h1')).toContainText('Match not found');
  } },
];

// ---- the tests --------------------------------------------------------------------------------------------------------

for (const width of WIDTHS) {
  test.describe(`stills at ${width}`, () => {
    for (const c of LB_CASES) {
      test(`${c.name}-${width}`, async ({ page }, info) => {
        await still(page, info, { url: c.url, width, state: c.state, name: c.name, reach: c.reach });
      });
    }
    for (const c of PLAYER_CASES) {
      test(`player-${c.state}-${width}`, async ({ page }, info) => {
        await still(page, info, { url: PLAYER_URL, width, state: c.state, name: `player-${c.state}`, reach: c.reach });
      });
    }
    for (const c of MATCH_CASES) {
      test(`match-${c.state}-${width}`, async ({ page }, info) => {
        await still(page, info, { url: MATCH_URL, width, state: c.state, name: `match-${c.state}`, reach: c.reach, ...(c.before ? { before: c.before } : {}) });
      });
    }
  });
}
