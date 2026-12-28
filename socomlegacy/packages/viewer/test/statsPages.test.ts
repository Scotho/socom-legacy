// @vitest-environment jsdom
/**
 * LCM-16 (the LCM plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; LCM.R11, R14, R18 (e); the owner,
 * 2026-11-09: "Take great care in polishing the UI of the pages we're building, they must meet or exceed project
 * standards"): `/match/<id>`, `/leaderboard` and `/player/<name>` are pages of the project site -- one chrome (the
 * shell of `projectSite/components.ts`: the ds emblem, the project nav with Leaderboard, Play, the skip link, the main
 * landmark, the footer), their own documents importing no launcher module, DOM built by `textContent`, one identity
 * block, every state designed. Product track (OT.R53): a browser adaptation, nothing of the game. Names and data invented.
 * LATER 1798 stage 2c (the owner, 2026-11-29: "make sure the subpages match the theme, and we lean towards less wordyness
 * and a clean visual display"): the match and player pages left the shell for the board's console look -- one stylesheet
 * for the three (`src/site/statsPage.css`, the `.sp` root: the launcher's tokens, the sky, the header, the sheets).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountMatchPage, type MatchPageData, type PageResponse } from '../src/matchPage';
import { mountPlayerPage } from '../src/playerPage';
import { leaderboardPage, type LeaderboardFetch } from '../src/leaderboard/leaderboardPage';
import { playerIdent } from '../src/site/playerLink';

const here = dirname(fileURLToPath(import.meta.url));
/** LATER 1798 stage 2b: the leaderboard's page modules, each held to the same imports and the same no-markup rule. */
const LEADERBOARD_MODULES = ['leaderboardPage', 'model', 'dom', 'rail', 'podium', 'list', 'detail', 'prompt', 'states', 'input', 'statsNav'];
const viewer = resolve(here, '..');
const read = (p: string): string => readFileSync(resolve(viewer, p), 'utf8');
const STARTED = Date.UTC(2026, 10, 9, 1, 41);
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(() => { document.body.replaceChildren(); document.title = ''; window.history.replaceState(null, '', '/'); });

const seat = (name: string, side: number, over: Record<string, unknown> = {}) => ({
  name, bot: false, side, joinedInProgress: false, playedMs: 1_860_000, kills: 3, deaths: 2, suicides: 0, teamKills: 0, headShots: 1, hits: 5, shots: 20,
  score: 10, bombsPlanted: 0, bombsDefused: 0, rescues: 0, roundsWon: 2, roundsLost: 1, assists: 0, damage: 0, medal: 3, tag: 'NSW', ...over,
});
const MATCH: MatchPageData = {
  match: {
    id: '41-3-5', map: 'MP2', mapName: 'Frostfire', mode: 'DEMOLITION', settings: { lobbyName: 'Scrims', respawn: false }, startedAt: STARTED,
    endedAt: STARTED + 31 * 60_000, ended: 'complete', counted: true, reason: null, replay: '/replays/abc', assistsTracked: true, live: false, region: 'us-central',
  },
  players: [seat('Ghostline', 0, { roundsWon: 1, roundsLost: 0 }), seat('Cinder', 1, { medal: 0, tag: '', roundsWon: 0, roundsLost: 1 })],
  rounds: [{ round: 1, winner: 0, reason: 'elimination', ms: 120_000 }],
  events: [{ round: 1, seq: 0, tick: 60, kind: 'kill', actor: 'Ghostline', target: 'Cinder', weapon: 'M4A1', part: 'head', how: 'weapon' }],
  awards: { mvp: { name: 'Ghostline', value: 10 }, topFragger: null, sharpshooter: null, mostAssists: null, firstBlood: null, bestRound: null },
};
const ok = (body: unknown): PageResponse => ({ ok: true, status: 200, json: async () => body });

const CAREER = {
  name: 'Ghostline', kills: 10, respawnKills: 0, plants: 0, defuses: 0, rescues: 0, timePlayed: 60, hitPct: 20, kd: 1.5, hsPct: 30, timePlayedText: '1 : 00',
  deaths: 7, games: 3, rating: 1500, clanTag: 'NSW', ladder: { position: 4, total: 10, rating: 1500, medal: 4 },
};
const playerFetch = (career: unknown = CAREER) => async (url: string): Promise<PageResponse> => {
  if (url.includes('/matches')) return ok({ matches: [] });
  if (url.endsWith('/weapons')) return ok({ weapons: [] });
  if (url.endsWith('/maps')) return ok({ maps: [{ map: 'MP2', mapName: 'Frostfire', matches: 2 }] });
  return ok(career);
};

const lbRow = (pos: number, name: string) => ({
  pos, name, clan: pos % 2 ? 'TAG' : null, medal: 5, score: 2000 - pos, kills: 100, deaths: 50, kd: 2, hsPct: 40, hitPct: 20, plants: 1, defuses: 1, rescues: 1,
  objectives: 3, assists: 2, timeSec: 3600, games: 9, respawnKills: 1,
});
const lbFetch: LeaderboardFetch = async (url) => {
  if (url.startsWith('/api/ladder/leaders')) {
    return { status: 200, body: { period: 'all', qualifier: 100, boards: { score: lbRow(1, 'A'), kills: lbRow(1, 'A'), kd: lbRow(1, 'A'), hs: lbRow(1, 'A'), objectives: lbRow(1, 'A') }, top3: [1, 2, 3].map((p) => ({ ...lbRow(p, `P${p}`), topMap: 'MP2' })) } };
  }
  const from = Number(/from=(\d+)/.exec(url)?.[1] ?? 4);
  return { status: 200, body: { by: 'score', period: 'all', total: 30, from, qualifier: null, assistsSince: null, rows: Array.from({ length: Math.min(25, 31 - from) }, (_, i) => lbRow(from + i, `P${from + i}`)) } };
};

async function matchShell(): Promise<HTMLElement> {
  mountMatchPage(document, window, '41-3-5', { fetch: async () => ok(MATCH), setTimer: () => {}, now: () => STARTED });
  await vi.waitFor(() => expect(document.querySelector('[data-state="ready"]')).not.toBeNull());
  return document.querySelector<HTMLElement>('.sp')!;
}
async function playerShell(career: unknown = CAREER, name = 'Ghostline'): Promise<HTMLElement> {
  mountPlayerPage(document, window, name, { fetch: playerFetch(career), now: () => STARTED });
  await vi.waitFor(() => expect(document.querySelector('[data-state="ready"]')).not.toBeNull());
  return document.querySelector<HTMLElement>('.sp')!;
}
async function boardShell(): Promise<HTMLElement> {
  const root = leaderboardPage({ fetchJson: lbFetch, base: '/' });
  document.body.append(root);
  await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
  return root;
}

describe('LATER 1798 2c: one look -- the board, the match page and the player page in the console look', () => {
  const pages: [string, () => Promise<HTMLElement>][] = [['match', matchShell], ['player', () => playerShell()], ['leaderboard', boardShell]];
  it.each(pages)('%s: the .sp root, the sky, the skip link to main, one h1 on its gold trim, the way back to Play', async (_name, make) => {
    const root = await make();
    expect(root.classList.contains('sp')).toBe(true);
    expect(root.classList.contains('project-shell')).toBe(false);
    expect(root.querySelector('.sp-sky')?.getAttribute('aria-hidden')).toBe('true');
    const skip = root.querySelector<HTMLAnchorElement>('a.s2u-skip')!;
    expect(root.querySelector(`main${skip.getAttribute('href')}`)).not.toBeNull();
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('.sp-trim')?.getAttribute('aria-hidden')).toBe('true');
    const play = root.querySelector<HTMLAnchorElement>('a.sp-home')!;
    expect(play.getAttribute('href')).toBe('/');
    expect(text(play)).toBe('Play');
    expect(play.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // no project shell: no site header, nav or footer
    expect(root.querySelector('.project-header, .project-nav, .project-footer, .lb-hdr, .mp-hdr, .pp-hdr')).toBeNull();
  });

  it('the subpages\' way back: a breadcrumb nav -- Play, Leaderboard, the page (the map\'s name, never the id; the player\'s)', async () => {
    const m = await matchShell();
    const crumbs = m.querySelector('nav.sp-crumbs[aria-label="Breadcrumb"] ol')!;
    expect([...crumbs.querySelectorAll('li')].map((li) => text(li))).toEqual(['Play', 'Leaderboard', 'Frostfire']);
    expect(crumbs.querySelector('a[href="/leaderboard"]')).not.toBeNull();
    expect(crumbs.querySelector('li:last-child [aria-current="page"]')).not.toBeNull();
    document.body.replaceChildren();
    const p = await playerShell();
    expect(text(p.querySelector('.sp-crumbs li:last-child'))).toBe('Ghostline');
  });

  it('every control is the look\'s own: a button, a tab, a chip, the way back, the skip link, a name or a match row', async () => {
    for (const make of [matchShell, () => playerShell()]) {
      const shell = await make();
      for (const el of shell.querySelectorAll<HTMLElement>('a[href], button, select, input')) {
        const okay = ['sp-btn', 'sp-tab', 'sp-chipbtn', 'sp-home', 's2u-skip', 'project-ident-name', 'project-name', 'sp-mrow'].some((c) => el.classList.contains(c));
        expect(okay, `<${el.tagName.toLowerCase()} class="${el.className}">${el.textContent}`).toBe(true);
      }
      document.body.replaceChildren();
    }
  });
});

describe('LCM-16: own documents, no launcher module', () => {
  it('match and player each have their own document under the leaderboard section, loading only their entry on the ds', () => {
    for (const [doc, entry, title] of [['leaderboard/match/index.html', 'match', 'Match · SOCOM II Legacy'], ['leaderboard/player/index.html', 'player', 'Player · SOCOM II Legacy']] as const) {
      const html = read(doc);
      expect(html).toContain(`<script type="module" src="/src/${entry}/main.ts"></script>`);
      expect(html).toContain('href="/src/ds/index.css"');
      expect(html).toContain('name="viewport"');
      expect(html).toContain('name="theme-color" content="#000e11"');
      expect(html).toContain(`<title>${title}</title>`);
      expect(html).toContain('<link rel="icon" href="data:," />');
      expect(html).not.toMatch(/console\/main|src\/entry\.ts/);
    }
  });

  it('the three entries import their page module and the stats pages\' stylesheet, and nothing else', () => {
    const imports = (src: string): string[] => [...src.matchAll(/^\s*import\s+(?:[^'"]*from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]!);
    // LATER 1798 stage 2c: the subpages take the board's look (statsPage.css), not the project site's stylesheet
    expect(imports(read('src/match/main.ts')).sort()).toEqual(['../matchPage', '../site/statsPage.css'].sort());
    expect(imports(read('src/player/main.ts')).sort()).toEqual(['../playerPage', '../site/statsPage.css'].sort());
    expect(imports(read('src/leaderboard/main.ts')).sort()).toEqual(['../site/statsPage.css', './leaderboard.css', './leaderboardPage'].sort());
  });

  it('the page modules import only the shell, the name helper and HS-041\'s shared result rule: no console, net, renderer, @s2u/ui index or other match module', () => {
    const imports = (src: string): string[] => [...src.matchAll(/^\s*import\s+(?:type\s+)?(?:[^'"]*from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]!);
    // WM-DATA-EV: the EVENTS tab's logic, a leaf -- held to importing nothing but the page's own types below, so the
    // page still reaches no game module through it
    // LATER 1798 2c: + the stats pages' formatters, glyphs, the board's DOM helpers and its key and pad grammar
    const allowed = new Set(['./site/playerLink', './projectSite/components', '../site/playerLink', '../projectSite/components', './matchPage', './matchEvents', '../site/statFormat', './api', '../site/glyphs', './focus',
      './site/statFormat', './site/glyphs', './leaderboard/dom', './leaderboard/statsNav',
      '../../match/src/stats/sideRounds',                               // HS-041: a leaf too, held below
      ...LEADERBOARD_MODULES.map((m) => `./${m}`)]);
    for (const file of ['src/matchPage.ts', 'src/playerPage.ts', ...LEADERBOARD_MODULES.map((m) => `src/leaderboard/${m}.ts`)]) {
      for (const spec of imports(read(file))) expect(allowed.has(spec), `${file} imports ${spec}`).toBe(true);
    }
    expect(imports(read('src/matchPage.ts'))).toContain('../../match/src/stats/sideRounds');
    expect(imports(read('../match/src/stats/sideRounds.ts'))).toEqual([]);
    expect(imports(read('src/matchEvents.ts'))).toEqual(['./matchPage']);
    expect(read('src/matchEvents.ts')).toMatch(/^import type \{ MatchPageData \} from '\.\/matchPage';$/m);
  });

  it('console/main.ts no longer boots the match or the player page; the lobby\'s live link stays', () => {
    const src = read('src/console/main.ts');
    expect(src).not.toMatch(/mountMatchPage|mountPlayerPage|playerPage|matchPageIdOf/);
    expect(src).toMatch(/mountLobbyLiveLink/);
  });

  it('no page module draws markup from strings or carries its own stylesheet', () => {
    for (const file of ['src/matchPage.ts', 'src/playerPage.ts', ...LEADERBOARD_MODULES.map((m) => `src/leaderboard/${m}.ts`)]) {
      const src = read(file);
      expect(src, file).not.toMatch(/\.innerHTML\s*=|insertAdjacentHTML|createElement\('style'\)/);
      expect(src, file).not.toMatch(/#[0-9a-f]{6}\b/i);
      expect(src, file).not.toMatch(/_CSS_ADAPTATION/);
    }
  });
});

describe('LCM-16: the identity block', () => {
  it('a fixed medal slot (with or without a medal), the tag in brackets above the name, the name as text with its title', () => {
    const withMedal = playerIdent(document, { name: 'Ghostline', tag: 'NSW', medal: 5 }, 'sm');
    const without = playerIdent(document, { name: 'Cinder', tag: '', medal: 0 }, 'sm');
    for (const id of [withMedal, without]) {
      expect(id.classList.contains('project-ident')).toBe(true);
      expect(id.classList.contains('project-ident--sm')).toBe(true);
      expect(id.firstElementChild?.classList.contains('project-ident-medal')).toBe(true);
    }
    expect(withMedal.querySelector('.project-ident-medal img')?.getAttribute('src')).toBe('/api/medals/5.png');
    expect(withMedal.querySelector('.project-ident-medal img')?.getAttribute('alt')).toBe('');
    expect(without.querySelector('img')).toBeNull();
    expect(text(withMedal.querySelector('.project-ident-tag'))).toBe('[NSW]');
    expect(without.querySelector('.project-ident-tag')).toBeNull();
    expect(withMedal.querySelector('.project-ident-tag')!.compareDocumentPosition(withMedal.querySelector('.project-ident-name')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(withMedal.querySelector('a.project-ident-name')?.getAttribute('href')).toBe('/player/Ghostline');
    expect(withMedal.querySelector('.project-ident-name')?.getAttribute('title')).toBe('Ghostline');
  });

  it('a tag already in brackets is not bracketed twice; a bot\'s name is text, not a link', () => {
    expect(text(playerIdent(document, { name: 'X', tag: '[RZR]', medal: 0 }, 'sm').querySelector('.project-ident-tag'))).toBe('[RZR]');
    const bot = playerIdent(document, { name: 'Rogue Bot', tag: '', medal: 0, bot: true }, 'sm');
    expect(bot.querySelector('a')).toBeNull();
    expect(text(bot.querySelector('.project-ident-name'))).toBe('Rogue Bot');
  });

  it('a medal that fails to load vanishes; its slot stays so the rows still align', () => {
    const id = playerIdent(document, { name: 'Ghostline', tag: '', medal: 2 }, 'md');
    id.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(id.querySelector('img')).toBeNull();
    expect(id.querySelector('.project-ident-medal')).not.toBeNull();
  });

  it('LCM-20: a single identity (an award, a card, a page head) fits its medal -- no medal, no slot; a table row keeps its fixed slot', () => {
    const bare = playerIdent(document, { name: 'Cinder', tag: 'RZR', medal: 0 }, 'sm', { medalSlot: 'fit' });
    expect(bare.querySelector('.project-ident-medal')).toBeNull();
    expect(bare.classList.contains('project-ident--no-medal')).toBe(true);
    expect(bare.firstElementChild?.classList.contains('project-ident-tag')).toBe(true);
    const medalled = playerIdent(document, { name: 'Ghostline', tag: '', medal: 3 }, 'md', { medalSlot: 'fit' });
    expect(medalled.querySelector('.project-ident-medal img')?.getAttribute('src')).toBe('/api/medals/3.png');
    expect(medalled.classList.contains('project-ident--no-medal')).toBe(false);
    // a fitted medal that fails to load takes its slot with it
    medalled.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(medalled.querySelector('.project-ident-medal')).toBeNull();
    expect(medalled.classList.contains('project-ident--no-medal')).toBe(true);
    // the default is the table's fixed slot
    expect(playerIdent(document, { name: 'Cinder', medal: 0 }, 'sm').querySelector('.project-ident-medal')).not.toBeNull();
  });

  it('LCM-20: the stats stylesheet lays a medal-less identity in one column, the tag and the name on the card\'s left edge', () => {
    const css = read('src/site/statsPage.css');
    expect(css).toMatch(/\.sp \.project-ident--no-medal \{[^}]*padding-left: 0/);
  });

  it.each([
    ['16 code points', 'ABCDEFGHIJKLMNOP'], ['quotes', 'O\'Neil "Ace"'], ['a script tag', '<script>x</script>'], ['an ampersand', 'Tom & Jerry'],
    ['unicode', 'Ｎａｍｅ✓ßÆ漢字'],
  ])('a hostile or long name (%s) is text, never markup, and carries its whole self in its title', (_label, name) => {
    const id = playerIdent(document, { name, tag: '<b>&', medal: 1 }, 'sm');
    expect(id.querySelector('script, b')).toBeNull();
    expect(text(id.querySelector('.project-ident-name'))).toBe(name.replace(/\s+/g, ' '));
    expect(id.querySelector('.project-ident-name')?.getAttribute('title')).toBe(name);
    expect(text(id.querySelector('.project-ident-tag'))).toBe('[<b>&]');
  });

  it('the stats stylesheet cuts a long name inside its row (one line, an ellipsis) and draws the medal pixelated', () => {
    const css = read('src/site/statsPage.css');
    expect(css).toMatch(/\.sp \.project-ident-name \{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap/);
    expect(css).toMatch(/\.sp \.project-ident-medal img \{[^}]*image-rendering: pixelated/);
  });
});

describe('LCM-16: images that fail', () => {
  it('the match head\'s map still that fails vanishes (the head draws on ink)', async () => {
    const shell = await matchShell();
    const still = shell.querySelector<HTMLImageElement>('img.sp-hero-still')!;
    expect(still.getAttribute('src')).toBe('/api/maps/MP2/still.png');
    expect(still.getAttribute('alt')).toBe('');
    still.dispatchEvent(new Event('error'));
    expect(shell.querySelector('img.sp-hero-still')).toBeNull();
  });

  it('a leaderboard medal that fails vanishes, in a card and in a row', async () => {
    const root = await boardShell();
    for (const img of [...root.querySelectorAll<HTMLImageElement>('.project-ident-medal img')]) img.dispatchEvent(new Event('error'));
    expect(root.querySelector('.project-ident-medal img')).toBeNull();
    expect(root.querySelectorAll('.project-ident-medal').length).toBeGreaterThan(3);
  });
});

describe('LCM-16: one title form, "<name> · SOCOM II Legacy"', () => {
  it('the match page: "<Map>: <Side> win <a>–<b> · SOCOM II Legacy", as central\'s head', async () => {
    await matchShell();
    expect(document.title).toBe('Frostfire: SEALs win 1–0 · SOCOM II Legacy');
  });
  it('the player page: "<name> · SOCOM II Legacy"', async () => {
    await playerShell();
    expect(document.title).toBe('Ghostline · SOCOM II Legacy');
  });
});

describe('LCM-16: the site css on ds tokens, the phone width and motion', () => {
  const css = read('src/projectSite/site.css');
  it('the site\'s rules hold no literal colour and no --s2u- declaration (projectSiteLook\'s rule, kept)', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    expect(css).not.toMatch(/--s2u-[a-z0-9-]+\s*:/);
  });
  it('LATER 1798 2c: the stats pages\' rules left site.css with them (statsPage.css holds them)', () => {
    expect(css).not.toMatch(/project-match-|project-player-|project-stat-table|project-ident|project-award|project-crumbs/);
  });
  it('the leaderboard has no second focus ring (the ds ring, its colour set); it folds at the console look\'s 1199 and 767 px', () => {
    const lb = read('src/leaderboard/leaderboard.css');
    expect(lb).not.toMatch(/outline:/);
    expect(read('src/site/statsPage.css')).toMatch(/--s2u-focus: var\(--s2u-lx-accent-hi\)/);
    expect(lb).toMatch(/@media \(max-width: 1199px\)/);
    expect(lb).toMatch(/@media \(max-width: 767px\)/);
  });
  it('the phone nav wraps (seven links) and never scrolls sideways', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 640px)'));
    expect(phone).toMatch(/\.project-nav \{[^}]*flex-wrap: wrap/);
  });
  // LCM-16 review fold: Oswald's own advances (fontkit over shared/fonts/oswald-normal-variable-latin.woff2, weight 400,
  // the narrowest) put the seven-link header at about 1224 px against the 1040 px reading measure (six links: about 1052),
  // so at every width the nav takes its own row under the brand and Play -- never a wrap that drops Play alone.
  it('at every width the nav has its own row under the brand and Play (seven links do not fit the 1040 px measure)', () => {
    const base = css.slice(0, css.indexOf('@media'));
    expect(base).toMatch(/\.project-nav \{[^}]*flex: 1 0 100%;[^}]*order: 3/);
    expect(base).toMatch(/\.project-launcher \{[^}]*margin-left: auto/);
  });
  it('LCM-20 (now statsPage.css): the side name keeps its own case ("SEALs") under every uppercase parent, and no rule uppercases it', () => {
    const sp = read('src/site/statsPage.css');
    expect(sp).toMatch(/\.sp-side-name \{[^}]*text-transform: none/);
    const clean = sp.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (m[1]!.includes('sp-side-name')) expect(m[2], m[1]).not.toMatch(/text-transform: uppercase/);
    }
  });
  it('LCM-20: no header label sits at the bottom or top of its row (the scoreboard\'s and the board\'s)', () => {
    expect(read('src/site/statsPage.css')).not.toMatch(/vertical-align: (bottom|top)/);
    expect(read('src/leaderboard/leaderboard.css')).not.toMatch(/vertical-align: (bottom|top)/);
  });
  it('LCM batch 1 (the shoot, now statsPage.css): at phone width a recent match keeps its result, K/D and score side by side', () => {
    const sp = read('src/site/statsPage.css');
    const phone = sp.slice(sp.lastIndexOf('@media (max-width: 767px)'));
    expect(phone).toMatch(/\.sp-mrow \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto auto auto;/);
    const clean = phone.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/display: none/.test(m[2]!)) expect(m[1], 'a phone rule hides the score').not.toMatch(/sp-mrow-score/);
    }
    expect(phone).toMatch(/\.sp-mrow-still, \.sp-mrow-chev \{ display: none; \}/);
  });
  it('LCM-20 (now statsPage.css): the award cards never leave an orphan -- all on one row when wide, three below 1100 px, two on a phone', () => {
    const sp = read('src/site/statsPage.css');
    expect(sp).toMatch(/\.sp-awards \{[^}]*grid-template-columns: repeat\(var\(--sp-awards-n, 5\), minmax\(0, 1fr\)\)/);
    expect(sp.slice(sp.indexOf('@media (max-width: 1099px)'))).toMatch(/\.sp-awards \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
    const phone = sp.slice(sp.lastIndexOf('@media (max-width: 767px)'));
    expect(phone).toMatch(/\.sp-awards \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    expect(phone).toMatch(/\.sp-award:last-child:nth-child\(odd\) \{[^}]*grid-column: 1 \/ -1/);
  });
  // LATER 1798 stage 2b (the owner's chosen ORIGINAL B): the console look on the launcher's own tokens and fonts
  describe('the leaderboard\'s console look', () => {
    const lb = read('src/leaderboard/leaderboard.css');
    const clean = lb.replace(/\/\*[\s\S]*?\*\//g, '');
    // LATER 1798 stage 2c: the look's tokens, ground and header are the stats pages' one stylesheet, shared with the board
    const sp = read('src/site/statsPage.css').replace(/\/\*[\s\S]*?\*\//g, '');
    it('no literal colour: every colour a --s2u-lx- token or a derived token on .sp', () => {
      for (const sheet of [clean, sp]) {
        expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
        expect(sheet).not.toMatch(/:\s*(black|white)\b/i);
      }
      for (const t of ['sky-top', 'sky-bottom', 'sheet', 'glow', 'trim', 'accent', 'accent-hi', 'on-accent', 'ink', 'good', 'bad', 'section', 'panel', 'panel-from', 'edge']) {
        expect(clean + sp, t).toMatch(new RegExp(`var\\(--s2u-lx-${t}\\)`));
      }
      expect(sp).toMatch(/\.sp \{[^}]*--sp-row: color-mix\(/);
    });
    it('one token block: the board declares none of the shared tokens again', () => {
      expect(clean).not.toMatch(/--sp-[a-z0-9-]+\s*:/);
      expect(clean).not.toMatch(/--lb-(ink|edge|glow|sheet|streak|row|me|hl|gold|accent|good|bad|shade|r)-?[a-z0-9-]*\s*:/);
      expect(clean).not.toMatch(/var\(--lb-(ink|edge|glow|sheet|streak|row|me|hl|gold|accent|good|bad|shade|r)-/);
    });
    it('the launcher\'s type: Saira Condensed italic 800 titles, Oswald labels, JetBrains Mono figures', () => {
      expect(sp).toMatch(/\.sp-top h1 \{[^}]*font-family: var\(--s2u-font-display\);[^}]*font-style: italic;[^}]*font-weight: 800/);
      expect(sp).toMatch(/\.sp \{[^}]*font-family: var\(--s2u-font-label\)/);
      expect(sp).toMatch(/\.sp-num \{[^}]*font-family: var\(--s2u-font-mono\);[^}]*font-variant-numeric: tabular-nums/);
      expect(clean).toMatch(/\.lb-cell \{[^}]*font-family: var\(--s2u-font-mono\);[^}]*font-variant-numeric: tabular-nums/);
    });
    it('the stage: rail, sheet and the sticky detail card from 1200 px; the sheet folds its columns by container query', () => {
      expect(clean).toMatch(/\.lb-stage \{[^}]*grid-template-columns: 228px minmax\(0, 1fr\) 300px/);
      expect(clean).toMatch(/\.lb-detail \{[^}]*position: sticky/);
      expect(clean).toMatch(/@media \(max-width: 1199px\) \{[^@]*\.lb-detail \{ display: none; \}/);
      expect(clean).toMatch(/\.lb-sheet \{[^}]*container: lb-sheet \/ inline-size/);
      expect(clean).toMatch(/@container lb-sheet \(max-width: 700px\)/);
      expect(clean).toMatch(/@container lb-sheet \(max-width: 540px\)/);
    });
    it('the focused row expands; the prompt bar is fixed at the foot and becomes touch buttons on a phone; reduced motion stills it', () => {
      expect(clean).toMatch(/\.lb-row\.is-focus \.lb-more \{ grid-template-rows: 1fr; \}/);
      expect(clean).toMatch(/\.lb-prompt \{[^}]*position: fixed;[^}]*bottom: 0/);
      const phone = clean.slice(clean.indexOf('@media (max-width: 767px)'));
      expect(phone).toMatch(/\.lb-pr \{[^}]*display: grid;[^}]*grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
    });
    it('the identity block styled in the shared sheet (no page loads site.css): one line, the medal pixelated', () => {
      expect(sp).toMatch(/\.sp \.project-ident-name \{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap/);
      expect(sp).toMatch(/\.sp \.project-ident-medal img \{[^}]*image-rendering: pixelated/);
      expect(read('src/projectSite/site.css')).not.toMatch(/\.lb-meta/);
    });
    it('reduced motion stills the whole look', () => {
      expect(sp).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*\.sp \*[^@]*animation: none !important;[^@]*transition: none !important/);
    });
  });
});
