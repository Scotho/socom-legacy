// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ConsoleController, pageList } from '../../src/console/grammar';
import { keepInView } from '../../src/console/render/frame';
import { prompts } from '../../src/console/render/legend';
import { isPlaceholderText, scrollServerCard, serverHtml, serverStatusView } from '../../src/console/render/server';
import { launcherBackLabel } from '../../src/console/routes';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, createState, homeItems, normalize, serverItems, serverRowCount, type Adapters } from '../../src/console/state';

/**
 * LUI-6 (the launcher submenus plan, `docs/plans/2026-12-09-launcher-submenus.md`, the row LUI-6; LUI.R1 (6, 7): "add a
 * batch to update our server status to use the same design", "merge server status and server information"; LUI.R5):
 * Home's Server status and Online's Server Information, which opened the same screen under two names, are one screen,
 * Server status, with two doors: Home's row and Online's row, now named alike (the controller reversed LUI.R5 in part
 * on 2026-12-09: Home keeps its row). The screen in the new design, built from the console's existing parts until LUI-0's shared
 * Browse template lands: a list on the left (the verbs, then the news, or the shared empty block when the server posts
 * none or only its placeholder text), a card on the right (the state as its hero, the universe, Users / Players / Rooms
 * as figures, the announcement as its own card). Version, patch level, uptime and region stay off. Back names, and
 * returns to, the category the screen was opened from. A browser adaptation (product track): nothing of the game.
 * Was (LR-3): one list of info rows titled Server Information, its Back always "Play online".
 */
type News = NonNullable<Adapters['server']['news']>;
type Reading = ReturnType<News>;
function draw(o: { status?: ReturnType<Adapters['server']['status']>; totals?: { players: number; rooms: number } | null; news?: Reading; pages?: ReturnType<Adapters['server']['pages']>; row?: number; cat?: string } = {}) {
  const A = sampleAdapters();
  A.server = {
    ...A.server,
    status: () => o.status ?? { word: 'ONLINE', ready: true, line: 'Online' },
    totals: () => (o.totals === undefined ? { players: 7, rooms: 3 } : o.totals),
    pages: () => o.pages ?? [],
    ...(o.news ? { news: () => o.news!, loadNews: () => { /* read */ }, universeLine: () => null } : {}),
  };
  const S = createState(A);
  S.cat = CATS.findIndex((c) => c.id === (o.cat ?? 'online'));
  S.screen = 'server';
  S.sv.row = o.row ?? 0;
  const box = document.createElement('div');
  box.innerHTML = serverHtml(S, A);
  return { box, A, S };
}
const OK: Reading = { universe: { kind: 'ok', name: 'US East', users: 12, max: 400, description: '', news: ['Double XP this weekend.'] }, announcement: { kind: 'ok', text: 'Welcome back, operators.' } };
/** A fact of the card: its value text and its tone, by its field. */
const field = (box: HTMLElement, id: string): [string, string] | null => {
  const e = box.querySelector<HTMLElement>(`[data-field="${id}"]`);
  return e ? [e.querySelector('[data-v]')?.textContent ?? '', e.dataset['tone'] ?? ''] : null;
};
const newsLines = (box: HTMLElement): string[] => [...box.querySelectorAll('[data-key="server-rows"] .cx-r--info .cx-r__label')].map((l) => l.textContent ?? '');
const card = (box: HTMLElement): HTMLElement => box.querySelector<HTMLElement>('aside.cx-drawer[data-key="server-card"]')!;

describe('LUI-6: one Server status screen, two doors (Home and Online)', () => {
  it('Online lists Server status once, third; Home keeps its Server status row, second; both open the server screen', () => {
    const A = sampleAdapters();
    const S = createState(A);
    expect(homeItems('online', S, A).map((x) => x.title)).toEqual(['Browse rooms', 'Leaderboard', 'Server status', 'Signed in as SPECTER']);
    expect(homeItems('online', S, A).filter((x) => x.act === 'server')).toHaveLength(1);
    expect(homeItems('online', S, A)[2]!.act).toBe('server');
    expect(homeItems('home', S, A).map((x) => x.act)).toEqual(['play', 'server', 'discord', 'github']);
    expect(homeItems('home', S, A)[1]!.title).toBe('Server status');
    S.mode = 'overlay';
    expect(homeItems('home', S, A).filter((x) => x.act === 'server')).toHaveLength(1);
    expect(homeItems('online', S, A).filter((x) => x.act === 'server')).toHaveLength(1);
  });

  it('both doors render the same screen: the same title, card and list, only the crumb names the door', () => {
    const home = draw({ news: OK, cat: 'home' }).box;
    const online = draw({ news: OK, cat: 'online' }).box;
    const body = (b: HTMLElement): string => b.querySelector('.cx-screen__body')!.innerHTML;
    expect(body(home)).toBe(body(online));
    expect(home.querySelector('h1.cx-title')!.textContent).toBe('Server status');
    expect(online.querySelector('h1.cx-title')!.textContent).toBe('Server status');
    expect(home.querySelector('.cx-back')!.textContent).toBe('Home');
    expect(online.querySelector('.cx-back')!.textContent).toBe('Play online');
  });

  it('the Online row carries the server figures in its line, or the state before the server reports them', () => {
    const A = sampleAdapters();
    const S = createState(A);
    const t = A.server.totals()!;
    const row = homeItems('online', S, A).find((x) => x.act === 'server')!;
    expect(row.sub).toBe(`${t.players} player${t.players === 1 ? '' : 's'} · ${t.rooms} room${t.rooms === 1 ? '' : 's'}`);
    A.server = { ...A.server, totals: () => null, status: () => ({ word: 'CHECKING', ready: false, line: 'Checking', alert: false }) };
    expect(homeItems('online', S, A).find((x) => x.act === 'server')!.sub).toBe('Checking');
  });
});

describe('LUI-6: Back by where the screen was opened from', () => {
  it('from Online: the crumb says Play online and Circle returns to Online on the Server status row', () => {
    const { box, S } = draw({ news: OK });
    expect(box.querySelector('.cx-back')!.textContent).toBe('Play online');
    expect(launcherBackLabel(S)).toBe('Play online');
  });

  it('from another category: the crumb names that category, as the label does', () => {
    for (const id of ['home', 'profile', 'options', 'experiments']) {
      const { box, S } = draw({ news: OK, cat: id });
      const label = CATS.find((c) => c.id === id)!.label;
      expect(box.querySelector('.cx-back')!.textContent, id).toBe(label);
      expect(launcherBackLabel(S), id).toBe(label);
    }
  });

  it('Circle returns to the door it came from: Home on its Server status row; Online on its; another category where it stood', () => {
    const A = sampleAdapters();
    const S = createState(A);
    const c = new ConsoleController(S, A, { render: vi.fn(), announce: vi.fn(), fit: vi.fn() });
    const home = CATS.findIndex((x) => x.id === 'home');
    S.cat = home;
    S.item[home] = 1;
    c.press('cross');
    expect(S.screen).toBe('server');
    S.item[home] = 0;
    c.press('circle');
    expect([S.screen, CATS[S.cat]!.id, S.item[home], homeItems('home', S, A)[S.item[home]!]!.act]).toEqual(['home', 'home', 1, 'server']);
    const online = CATS.findIndex((x) => x.id === 'online');
    S.cat = online;
    S.item[online] = 0;
    c.doAct('server');
    expect(S.screen).toBe('server');
    c.press('circle');
    expect([S.screen, CATS[S.cat]!.id, homeItems('online', S, A)[S.item[online]!]!.act]).toEqual(['home', 'online', 'server']);
    const profile = CATS.findIndex((x) => x.id === 'profile');
    S.cat = profile;
    S.item[profile] = 2;
    c.doAct('server');
    c.press('circle');
    expect([S.screen, CATS[S.cat]!.id, S.item[profile]]).toEqual(['home', 'profile', 2]);
    c.dispose();
  });
});

describe('LUI-6: the screen in the new design', () => {
  it('the head: the crumb, the title Server status, one line of description', () => {
    const { box } = draw({ news: OK });
    expect(box.querySelector('section.cx-screen[data-key="server"]')!.getAttribute('aria-label')).toBe('Server status');
    expect(box.querySelector('h1.cx-title')!.textContent).toBe('Server status');
    expect(box.querySelector('.cx-screenhead__desc')?.textContent ?? '').not.toBe('');
    expect(box.querySelector('.cx-item')).toBeNull();
  });

  it('the card: the state as its hero, the universe, then Users, Players and Rooms as figures', () => {
    const { box } = draw({ news: OK });
    const c = card(box);
    expect(c).not.toBeNull();
    expect(c.querySelector('[data-field="state"]')!.classList.contains('cx-drawer__map')).toBe(true);
    expect(field(c, 'state')).toEqual(['Online', 'good']);
    expect(field(c, 'universe')).toEqual(['US East', '']);
    expect([...c.querySelectorAll('.cx-sides .cx-side')].map((t) => [t.querySelector('.cx-side__name')!.textContent, t.querySelector('.cx-side__n')!.textContent]))
      .toEqual([['Users', '12/400'], ['Players', '7'], ['Rooms', '3']]);
  });

  it('the state wording and tone: Checking is warn, Offline with its retry is bad', () => {
    expect(field(card(draw({ status: { word: 'CHECKING', ready: false, line: 'Checking', alert: false } }).box), 'state')).toEqual(['Checking', 'warn']);
    expect(field(card(draw({ status: { word: 'OFFLINE', ready: false, line: 'Offline · Retrying...', alert: true } }).box), 'state')).toEqual(['Offline · Retrying...', 'bad']);
    expect(field(card(draw({ status: { word: 'UNAVAILABLE', ready: false, line: 'Server unavailable · Retrying...', alert: true } }).box), 'state')).toEqual(['Server unavailable · Retrying...', 'bad']);
  });

  it('a figure the server has not reported is absent: no build, version, patch, uptime or region anywhere', () => {
    const { box } = draw({ totals: null });
    const c = card(box);
    expect(field(c, 'state')).toEqual(['Online', 'good']);
    expect(c.querySelectorAll('.cx-side')).toHaveLength(0);
    expect(field(c, 'universe')).toBeNull();
    expect(box.textContent ?? '').not.toMatch(/\b(build|version|patch|uptime|region)\b/i);
  });

  it('the universe waiting and failing, in the news dialog words; no users figure before it answers', () => {
    const waiting = card(draw({ news: { universe: { kind: 'waiting' }, announcement: { kind: 'signed-out' } } }).box);
    expect(field(waiting, 'universe')).toEqual(['Reading the universe…', '']);
    expect(waiting.querySelector('[data-field="users"]')).toBeNull();
    const failed = card(draw({ news: { universe: { kind: 'failed' }, announcement: { kind: 'failed' } } }).box);
    expect(field(failed, 'universe')).toEqual(['The universe did not answer.', 'warn']);
  });

  it('the announcement is its own card in the card, in the news dialog words; none without a news source', () => {
    const lines = (b: HTMLElement): string[] => [...card(b).querySelectorAll('[data-card="announcement"] .cx-readout__line')].map((l) => l.textContent ?? '');
    const ok = draw({ news: OK }).box;
    expect(card(ok).querySelector('[data-card="announcement"] .cx-readout__head')!.textContent).toBe('Announcement');
    expect(lines(ok)).toEqual(['Welcome back, operators.']);
    expect(lines(draw({ news: { ...OK, announcement: { kind: 'signed-out' } } }).box)).toEqual(["Sign in to read the server's announcement."]);
    expect(lines(draw({ news: { ...OK, announcement: { kind: 'waiting' } } }).box)).toEqual(['Reading the announcement…']);
    expect(lines(draw({ news: { ...OK, announcement: { kind: 'failed' } } }).box)).toEqual(['The announcement did not answer.']);
    expect(card(draw().box).querySelector('[data-card="announcement"]')).toBeNull();
  });

  it('the news are rows under their header, a row per line of the joined text, the description first', () => {
    const news: Reading = { universe: { kind: 'ok', name: 'Main', users: 3, max: 100, description: 'Welcome!\nHave fun.', news: ['Featuring:\n- Frost', 'fire, Night Stalker\n\n- Replays'] }, announcement: { kind: 'ok', text: 'Hello' } };
    const { box } = draw({ news });
    expect([...box.querySelectorAll('[data-key="server-rows"] .cx-r--header')].map((h) => h.textContent)).toEqual(['News']);
    expect(newsLines(box)).toEqual(['Welcome!', 'Have fun.', 'Featuring:', '- Frostfire, Night Stalker', '- Replays']);
    expect(box.querySelector('[data-key="server-rows"] .cx-empty')).toBeNull();
  });
});

describe('LUI-6: no placeholder text reaches a player', () => {
  // A local build of central answers its placeholder texts until the owner writes ours (central `serverTexts.ts`, H73):
  // "Placeholder server news: ..." was drawn on a real render (the review of 2026-12-09). It is never shown.
  const PLACEHOLDER_NEWS = 'Placeholder server news: the owner writes the news in texts.json (H73).';
  const PLACEHOLDER_DESC = 'Placeholder description: the owner writes this universe text in texts.json (H73).';

  it('a text that says it is a placeholder is one, whatever its case; a real text is not', () => {
    expect(isPlaceholderText(PLACEHOLDER_NEWS)).toBe(true);
    expect(isPlaceholderText(`  ${PLACEHOLDER_DESC}`)).toBe(true);
    expect(isPlaceholderText('PLACEHOLDER USER AGREEMENT. This text is a placeholder.')).toBe(true);
    expect(isPlaceholderText('Double XP this weekend.')).toBe(false);
    expect(isPlaceholderText('Placeholders are gone: the new maps are in.')).toBe(false);
    expect(isPlaceholderText('')).toBe(false);
  });

  it('placeholder news and description: the shared empty block, no row of either', () => {
    const news: Reading = { universe: { kind: 'ok', name: 'SOCOM 2 Legacy', users: 8, max: 256, description: PLACEHOLDER_DESC, news: [PLACEHOLDER_NEWS] }, announcement: { kind: 'ok', text: 'No server messages.' } };
    const { box } = draw({ news });
    expect(newsLines(box)).toEqual([]);
    expect(box.textContent ?? '').not.toMatch(/placeholder/i);
    const empty = box.querySelector('[data-key="server-rows"] .cx-empty[data-field="news-empty"]')!;
    expect(empty).not.toBeNull();
    expect(empty.querySelector('.cx-item__title')!.textContent).toBe('No server news');
    expect(empty.querySelector('.cx-item__sub')!.textContent).not.toBe('');
  });

  it('a real description beside placeholder news keeps the description alone', () => {
    const news: Reading = { universe: { kind: 'ok', name: 'Main', users: 3, max: 100, description: 'The main universe', news: [PLACEHOLDER_NEWS] }, announcement: { kind: 'ok', text: 'Hello' } };
    expect(newsLines(draw({ news }).box)).toEqual(['The main universe']);
  });

  it('no news at all: the same empty block; while the universe is read, and when it fails, the block says so', () => {
    const title = (b: HTMLElement): string => b.querySelector('[data-field="news-empty"] .cx-item__title')?.textContent ?? '';
    expect(title(draw({ news: { ...OK, universe: { kind: 'ok', name: 'Main', users: 1, max: 10, description: '', news: [] } } }).box)).toBe('No server news');
    expect(title(draw().box)).toBe('No server news');
    expect(title(draw({ news: { universe: { kind: 'waiting' }, announcement: { kind: 'signed-out' } } }).box)).toBe('Reading the news');
    expect(title(draw({ news: { universe: { kind: 'failed' }, announcement: { kind: 'failed' } } }).box)).toBe('The news did not answer.');
  });

  it('the view model drops the placeholder too (what the screen draws)', () => {
    const A = sampleAdapters();
    A.server = { ...A.server, news: () => ({ universe: { kind: 'ok', name: 'Main', users: 3, max: 100, description: PLACEHOLDER_DESC, news: [PLACEHOLDER_NEWS] }, announcement: { kind: 'ok', text: 'Hello' } }) };
    const v = serverStatusView(A);
    expect(v.news).toEqual([]);
    expect(v.newsEmpty?.title).toBe('No server news');
    expect(v.announcement).toEqual(['Hello']);
  });
});

describe('LUI-6: the verbs keep their order, acts and focus', () => {
  it('Refresh an action row, each page a link row, first in the list; the focus is S.sv.row', () => {
    const pages = [{ icon: 'alert' as const, name: 'Report a problem', sub: 'Tell us what went wrong', verb: 'Report', act: 'report' }];
    const { box, A, S } = draw({ news: OK, pages, row: 1 });
    // the verbs are the list rows; the announcement card (the last pad stop, a `svrow` too since fe6a5f1c36) is the card
    const verbs = [...box.querySelectorAll<HTMLElement>('[data-key="server-rows"] [data-act="svrow"]')];
    expect(verbs).toHaveLength(serverItems(A).length);
    expect(box.querySelectorAll('[data-act="svrow"]')).toHaveLength(serverItems(A).length + 1);
    expect(verbs.map((v) => v.dataset['i'])).toEqual(['0', '1']);
    expect(verbs[0]!.classList.contains('cx-r--action')).toBe(true);
    expect(verbs[0]!.querySelector('.cx-r__label')!.textContent).toBe('Refresh');
    expect(verbs[1]!.classList.contains('cx-r--link')).toBe(true);
    expect(verbs[1]!.querySelector('.cx-r__label')!.textContent).toBe('Report a problem');
    expect(verbs[1]!.querySelector('.cx-r__hint')!.textContent).toBe('Tell us what went wrong');
    expect(verbs.map((v) => v.classList.contains('is-focused'))).toEqual([false, true]);
    expect(S.sv.row).toBe(1);
    expect(box.querySelectorAll('.is-focused')).toHaveLength(1);
    const list = box.querySelector('[data-key="server-rows"]')!;
    expect(list.firstElementChild).toBe(verbs[0]);
  });
});

/**
 * LUI-6, the re-render of 2026-12-09: the card body scrolls as a last resort (a long announcement), and nothing on this
 * screen scrolled it by pad (L2 / R2 page the verbs, `pageList`; no stick scrolls a box). So the announcement card is the
 * last pad stop of the screen: Down from the last verb focuses it, and the frame keeps a focused element in view inside its
 * scroll box (`render/frame.ts`, CX-11), the card body being one (`data-scroll`). Cross there does nothing; the pointer
 * and Tab reach it too.
 */
describe('LUI-6: a long announcement is read by pad: the card is the last pad stop', () => {
  function pad(news: boolean) {
    const A = sampleAdapters();
    if (news) A.server = { ...A.server, news: () => OK, loadNews: () => { /* read */ }, universeLine: () => null };
    const S = createState(A);
    const c = new ConsoleController(S, A, { render: vi.fn(), announce: vi.fn(), fit: vi.fn() });
    S.cat = CATS.findIndex((x) => x.id === 'online');
    c.doAct('server');
    return { A, S, c };
  }

  it('with an announcement: one stop more than the verbs; Down reaches the card, it draws focused, reachable and in a scroll box', () => {
    const { A, S, c } = pad(true);
    expect(serverRowCount(A)).toBe(serverItems(A).length + 1);
    for (let i = 0; i < 6; i++) c.press('down');
    expect(S.sv.row).toBe(serverItems(A).length);
    normalize(S, A);
    expect(S.sv.row).toBe(serverItems(A).length);                     // a draw keeps the stop
    const box = document.createElement('div');
    box.innerHTML = serverHtml(S, A);
    const card = box.querySelector<HTMLElement>('[data-card="announcement"]')!;
    expect(card.classList.contains('is-focused')).toBe(true);
    expect(card.getAttribute('tabindex')).toBe('0');
    expect(card.dataset['act']).toBe('svrow');
    expect(card.dataset['i']).toBe(String(serverItems(A).length));
    expect(card.closest('[data-scroll]')).not.toBeNull();
    expect(box.querySelectorAll('.is-focused')).toHaveLength(1);
    const before = S.screen;
    c.press('cross');
    expect(S.screen).toBe(before);
    c.press('up');
    expect(S.sv.row).toBe(serverItems(A).length - 1);
    c.dispose();
  });

  it('with no news source there is no announcement stop: Down holds on the last verb', () => {
    const { A, S, c } = pad(false);
    expect(serverRowCount(A)).toBe(serverItems(A).length);
    for (let i = 0; i < 6; i++) c.press('down');
    expect(S.sv.row).toBe(serverItems(A).length - 1);
    c.dispose();
  });
});

/**
 * LUI-6, the render of fe6a5f1c36 with a 14-line announcement at 1280x720 (332 px in a 297 px box): it could not be read
 * whole by pad. Now: on focus arriving the card keeps the announcement's TOP in view (`keepInView`: an element taller than
 * its box shows its top); while it has focus, Down and R2 scroll the card a step until its end is in view, and stay (it is
 * the last stop); Up and L2 scroll back to the top, and only then Up moves the focus to the last action. The host does
 * the scroll (`scrollCard`, the page's `scrollServerCard`: it answers whether it moved). The hint bar says Read.
 */
describe('LUI-6: a long announcement is read whole by pad', () => {
  function tall(moves: boolean[]) {
    const A = sampleAdapters();
    A.server = { ...A.server, news: () => OK, loadNews: () => { /* read */ }, universeLine: () => null };
    const S = createState(A);
    const scrollCard = vi.fn((_d: -1 | 1) => moves.shift() ?? false);
    const c = new ConsoleController(S, A, { render: vi.fn(), announce: vi.fn(), fit: vi.fn(), scrollCard });
    S.cat = CATS.findIndex((x) => x.id === 'online');
    c.doAct('server');
    const last = serverItems(A).length - 1;
    S.sv.row = last;
    c.press('down');
    return { A, S, c, scrollCard, last };
  }

  it('Down reaches the card without a scroll; then Down scrolls until the end is in view, and the focus stays', () => {
    const { A, S, c, scrollCard } = tall([true, true, false]);
    expect(S.sv.row).toBe(serverItems(A).length);
    expect(scrollCard).not.toHaveBeenCalled();
    c.press('down');
    c.press('down');
    expect(scrollCard.mock.calls).toEqual([[1], [1]]);
    expect(S.sv.row).toBe(serverItems(A).length);
    c.press('down');                                                  // the end is in view: nothing moves, the focus stays
    expect(S.sv.row).toBe(serverItems(A).length);
    c.dispose();
  });

  it('Up scrolls back to the top first; at the top it moves the focus to the last action', () => {
    const { S, c, scrollCard, last } = tall([true, false]);
    c.press('up');
    expect(S.sv.row).toBe(last + 1);
    c.press('up');
    expect(scrollCard.mock.calls).toEqual([[-1], [-1]]);
    expect(S.sv.row).toBe(last);
    c.dispose();
  });

  it('L2 / R2 on the card page the card, never send the focus back to Refresh', () => {
    const { A, S, c, scrollCard } = tall([true, true]);
    expect(pageList(S, A)).toBeNull();
    c.press('r2');
    c.press('l2');
    expect(scrollCard.mock.calls).toEqual([[1], [-1]]);
    expect(S.sv.row).toBe(serverItems(A).length);
    c.dispose();
  });

  it('the hint bar says Read on the card, and offers no Cross there', () => {
    const { A, S, c } = tall([]);
    const said = prompts(S, A).map((p) => [p.k, p.label]);
    expect(said).toContainEqual(['dpad-v', 'Read']);
    expect(said.some((p) => p[0] === 'cross')).toBe(false);
    c.dispose();
  });

  it('the page scroll at the short landscape rule: the readout first while it has room, then the card body, then nothing', () => {
    // LATER 2350 with LUI-6 (the 844x390 render): `console.css` makes the readout its own scroller there (max-height 100%,
    // overflow-y auto), so the innermost box with room in the pressed direction is scrolled, one box a press.
    document.body.innerHTML = '<div id="stage"><div data-key="server-card-body"><section data-card="announcement"></section></div></div>';
    const box = document.querySelector<HTMLElement>('[data-key="server-card-body"]')!;
    const ann = document.querySelector<HTMLElement>('[data-card="announcement"]')!;
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 297 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 400 });
    Object.defineProperty(ann, 'clientHeight', { configurable: true, value: 65 });
    Object.defineProperty(ann, 'scrollHeight', { configurable: true, value: 200 });
    box.scrollTop = 0; ann.scrollTop = 0;
    const at = (): [number, number] => [ann.scrollTop, box.scrollTop];
    expect(scrollServerCard(document, 1)).toBe(true); expect(at()).toEqual([48, 0]);
    expect(scrollServerCard(document, 1)).toBe(true); expect(at()).toEqual([96, 0]);
    expect(scrollServerCard(document, 1)).toBe(true); expect(at()).toEqual([135, 0]);   // the readout end
    expect(scrollServerCard(document, 1)).toBe(true); expect(at()).toEqual([135, 103]); // then the body, the next press
    expect(scrollServerCard(document, 1)).toBe(false); expect(at()).toEqual([135, 103]);
    expect(scrollServerCard(document, -1)).toBe(true); expect(at()).toEqual([87, 103]);  // Up: the readout first again
    expect(scrollServerCard(document, -1)).toBe(true); expect(at()).toEqual([39, 103]);
    expect(scrollServerCard(document, -1)).toBe(true); expect(at()).toEqual([0, 103]);
    expect(scrollServerCard(document, -1)).toBe(true); expect(at()).toEqual([0, 0]);
    expect(scrollServerCard(document, -1)).toBe(false);
    document.body.innerHTML = '';
  });

  it('the page scroll keeps a 1 px tolerance: less than a pixel of room is none, and a read-back under a pixel is no move', () => {
    // LATER 2350 with LUI-6 (the 844x390 render): a fractional layout must not make a press that answers moved with
    // nothing seen, nor an endless flip.
    document.body.innerHTML = '<div id="stage"><div data-key="server-card-body"></div></div>';
    const box = document.querySelector<HTMLElement>('[data-key="server-card-body"]')!;
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 200 });
    box.scrollTop = 99.5;                                              // half a pixel from its end
    expect(scrollServerCard(document, 1)).toBe(false);
    let stored = 0;                                                    // an engine that keeps only half of a 1 px write
    Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => stored, set: (v: number) => { stored = stored + (v - stored) / 2; } });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 101 });
    expect(scrollServerCard(document, 1), 'a read-back under a pixel').toBe(false);
    stored = 0;
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 200 });
    expect(scrollServerCard(document, 1), 'a real step still moves').toBe(true);
    document.body.innerHTML = '';
  });

  it('the page scroll: a step of three quarters of the box, bounded; it answers whether it moved', () => {
    document.body.innerHTML = '<div id="stage"><div data-key="server-card-body"></div></div>';
    const box = document.querySelector<HTMLElement>('[data-key="server-card-body"]')!;
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 297 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 600 });
    box.scrollTop = 0;
    expect(scrollServerCard(document, 1)).toBe(true);
    expect(box.scrollTop).toBe(222);
    expect(scrollServerCard(document, 1)).toBe(true);
    expect(box.scrollTop).toBe(303);
    expect(scrollServerCard(document, 1)).toBe(false);
    expect(scrollServerCard(document, -1)).toBe(true);
    expect(scrollServerCard(document, -1)).toBe(true);
    expect(box.scrollTop).toBe(0);
    expect(scrollServerCard(document, -1)).toBe(false);
    document.body.innerHTML = '';
    expect(scrollServerCard(document, 1)).toBe(false);
  });

  it('focus arriving on an element taller than its box keeps its top in view; a short one goes to the nearest edge as before', () => {
    const box = document.createElement('div');
    const el = document.createElement('div');
    document.body.append(box);
    const rect = (e: HTMLElement, top: number, height: number): void => {
      e.getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    };
    rect(box, 100, 297);
    rect(el, 150, 332);
    box.scrollTop = 0;
    keepInView(box, el);
    expect(box.scrollTop).toBe(50);                                   // its heading at the box top (was: +85, its end)
    rect(el, 350, 70);
    box.scrollTop = 0;
    keepInView(box, el);
    expect(box.scrollTop).toBe(23);
    box.remove();
  });
});
