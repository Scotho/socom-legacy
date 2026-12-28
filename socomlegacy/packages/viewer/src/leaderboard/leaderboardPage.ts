/**
 * LATER 1798 stage 2b (the owner's chosen ORIGINAL B, "launcher console", 2026-11-29: "less wordy, visually very pleasant
 * with lots of data present, optimized for console but a pleasant experience on desktop"; the design is the direction
 * mock `dir-b-console.html`): the public `/leaderboard` page in the launcher's console look. **Product track (OT.R53), a
 * browser adaptation throughout**: it reads central's public routes (`./api`: `/api/ladder/leaders`, `/board`, `/weapons`,
 * `/find`) and changes nothing the game does.
 *
 * It keeps the rulings the page carried (LCM-11b to LCM-LB): LCM.R11 the top 3 as cards (`./podium`) and the list from
 * No. 4, 25 a page (`./list`); LCM.R13 the 13 boards and 3 periods central serves, the rail's five tab boards with each
 * one's No. 1 from `/leaders` and the other eight under More (`./rail`), and a column head that is a board asks it
 * (`COLUMN_BOARDS_ADAPTATION`); LCM.R12 one chip, "Game ranking" on Score over all time (the game's own Player Ranking) and on the Clans tab over all time (its CLAN RANKING, 2c)
 * and "Ours" on every other; the kills board's weapon filter; find (`ladderClient.find`, 404 "No ranked player"); the
 * state in the address (`?by=&period=&from=&weapon=`, read by hand: the playtest table owns this package's
 * `URLSearchParams` keys), Back / Forward; `mountLeaderboard` and its dispose. The page leaves the project site's
 * shell: its own header (a way back to the site: Play), the skip link and the main landmark. LATER 1798 stage 6 (the
 * owner's "Yes, min 25 games for W/L" and "Clans: Yes, in v0.4.35", R79(b)): W, L and W/L as central serves them (a
 * dash only for a row without them), the Wins and W/L boards under More (W/L's qualifier and all time's "since" two
 * small labels), and the Clans tab (`/api/ladder/clans`: rank, tag, name, members, score; LATER 1894: a week or a day too, "Ours"). Input: the keyboard and the Gamepad API through stage 2a's model (`./focus`,
 * `./input`), the prompt bar the same buttons (`./prompt`). Every string goes through `textContent`.
 */
import { hasPlayerPage, playerHref } from '../site/playerLink';
import { footerLine } from '../projectSite/components';
import {
  boardUrl, defaultLadderFetch, findUrl, ladderClient, leadersUrl, weaponsUrl,
  type BoardAnswer, type BoardBy, type BoardPeriod, type BoardRow, type BoardTab, type ClanBy, type ClanRow, type ClansAnswer, type LadderFetch, type LeadersAnswer,
  type WeaponsAnswer,
} from './api';
import { accText, hsText, int } from '../site/statFormat';
import { iconEl, padButtonEl } from '../site/glyphs';
import { FOCUS_START, step, type BoardButton, type FocusState } from './focus';
import { button, el, hidden, LEADERBOARD_API_ADAPTATION } from './dom';
import {
  ago, BOARD_BYS, CLAN_SORTS, COLUMN_BOARDS_ADAPTATION, isGameRanking, isRatio, LEADERBOARD_CLAN_MATCH_MIN_MEMBERS_ADAPTATION, LEADERBOARD_CLAN_MIN_WL_GAMES_ADAPTATION,
  LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION, LEADERBOARD_FIRST_ROW_ADAPTATION, nextClanSort,
  LEADERBOARD_MIN_KILLS_ADAPTATION, LEADERBOARD_MIN_WL_GAMES_ADAPTATION, LEADERBOARD_PAGE_SIZE_ADAPTATION, LEADERBOARD_TOP_CARDS_ADAPTATION,
  pageFromForPos, pageStarts, PERIODS, periodLabel, RAIL, railOf, sinceText, type RailBy,
} from './model';
import { rail as makeRail } from './rail';
import { podium, type CardRow } from './podium';
import { clanList, LEADERBOARD_PAGER_SPAN_ADAPTATION, list, pager } from './list';
import { detail } from './detail';
import { prompt, promptSquare } from './prompt';
import { skeleton, staleChip, statePanel } from './states';
import { bindKeys, bindPads, browserPads, type KeySource, type PadSource } from './input';

// the names every earlier importer used, kept
export { accText, boardUrl, COLUMN_BOARDS_ADAPTATION, findUrl, hsText, leadersUrl, weaponsUrl };
export { LEADERBOARD_API_ADAPTATION, LEADERBOARD_FIRST_ROW_ADAPTATION, LEADERBOARD_MIN_KILLS_ADAPTATION, LEADERBOARD_PAGE_SIZE_ADAPTATION, LEADERBOARD_PAGER_SPAN_ADAPTATION, LEADERBOARD_TOP_CARDS_ADAPTATION };
export { pageFromForPos, pageStarts };
export type { BoardBy, BoardPeriod, BoardRow, BoardTab };

/** What the page asks central: a route's status and its parsed body. A thrown error is a failed ask (`./api`'s `LadderFetch`). */
export type LeaderboardFetch = LadderFetch;

/**
 * LCM-LB (the owner's "include a weapon filter in the leaderboard on the kills table", 2026-11-10): the kills board alone
 * takes a weapon -- `/weapons`' list for the period, "All weapons" first; a period change keeps it, another board drops
 * it, and a weapon the period does not list falls back to all weapons, said (`LEADERBOARD_UNKNOWN_WEAPON_ADAPTATION`).
 */
export const LEADERBOARD_WEAPON_FILTER_ADAPTATION = 'kills by weapon: the kills board only, the period\'s listed weapons; else all weapons' as const;
/** LCM-LB: what the page says when the address names a weapon the period does not list. */
export const LEADERBOARD_UNKNOWN_WEAPON_ADAPTATION = 'No kills with that weapon in this period.';
/** LATER 1798 stage 2b: an answer older than this (by its own `at`) is stale -- the lamp goes gold and a chip says its age. */
export const LEADERBOARD_STALE_AFTER_ADAPTATION = 15 * 60_000;
/** The seat-boards review, item 4: how often a shown answer's age (the lamp, the stale chip) is painted again. */
export const LEADERBOARD_TICK_ADAPTATION = 60_000;

export interface LeaderboardDeps {
  fetchJson?: LeaderboardFetch;
  /** The site's base path, for the way back to it. Default Vite's `BASE_URL`. */
  base?: string;
  now?: () => number;
  /** The address the state is read from and written to (tests); default the window's. */
  location?: Pick<Location, 'search' | 'pathname'>;
  history?: Pick<History, 'pushState' | 'replaceState'>;
  /** Where `popstate` is heard (tests); default the window. */
  events?: Pick<Window, 'addEventListener'> & Partial<Pick<Window, 'removeEventListener'>>;
  /** Where key presses are heard; default the document. */
  keys?: KeySource | null;
  /** The Gamepad API; default the browser's, none where it has none. */
  pads?: PadSource | null;
  /** Opens a player's record (Cross on an open card) and the launcher (Circle on the rail); default the window's location. */
  open?: (href: string) => void;
  /** Whether the detail card shows (from 1200 px); default the window's width. */
  wide?: () => boolean;
}

/** LATER 1894: `sort` the Clans tab's (Score on every other board). */
interface State { by: RailBy; period: BoardPeriod; from: number; weapon: string | null; sort: ClanBy; mark: number | null }
interface Data { leaders: LeadersAnswer; top: CardRow[]; page: BoardAnswer; at: number; weapons: WeaponsAnswer | null }
/** LATER 1798 stage 6: the Clans tab's answer and when it came (it carries no `at`). */
interface ClanData { page: ClansAnswer; at: number }

/** LATER 1798 stage 6: a view's first list position -- No. 4 on a players' board (the cards hold 1-3), No. 1 on the Clans tab. */
const firstRowOf = (by: RailBy): number => (by === 'clans' ? LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION : LEADERBOARD_FIRST_ROW_ADAPTATION);
/** The control the pointer or keyboard pressed, focused again once the sheet is drawn anew. */
type Refocus = { kind: 'page'; label: string } | { kind: 'col'; c: string } | { kind: 'item' } | null;

/** A query value by hand (the playtest table owns this package's `URLSearchParams` keys): the first `key=`, decoded. */
function queryValue(search: string, key: string): string | null {
  for (const part of search.replace(/^\?/, '').split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq) !== key) continue;
    try { return decodeURIComponent(part.slice(eq + 1)); } catch { return null; }
  }
  return null;
}

/** The state an address names (`?by=&period=&from=&weapon=&sort=`); anything it does not name, or names badly, the default. */
export function stateOf(search: string): Omit<State, 'mark'> {
  const by = queryValue(search, 'by');
  const period = queryValue(search, 'period');
  const board: RailBy = BOARD_BYS.includes(by as RailBy) ? by as RailBy : 'score';
  const first = firstRowOf(board);
  const from = Number(queryValue(search, 'from') ?? first);
  const page = Number.isInteger(from) && from >= first && (from - first) % LEADERBOARD_PAGE_SIZE_ADAPTATION === 0;
  const weapon = queryValue(search, 'weapon');
  const sort = queryValue(search, 'sort');
  return {
    by: board,
    // LATER 1894: the Clans tab has the three periods too (all time the game's CLAN RANKING, a week or a day ours)
    period: PERIODS.some((p) => p.period === period) ? period as BoardPeriod : 'all',
    from: page ? from : first,
    weapon: board === 'kills' && weapon ? weapon : null,
    // LATER 1894: the Clans tab's sort, Score on any other board or a sort it does not know
    sort: board === 'clans' && CLAN_SORTS.includes(sort as ClanBy) ? sort as ClanBy : 'score',
  };
}
/** The query a state writes: only what differs from Score, All time, the first page, all weapons (LATER 1894: the Clans tab's Score sort). */
export function queryOf(s: Omit<State, 'mark' | 'sort'> & { sort?: ClanBy }): string {
  const parts = [...(s.by !== 'score' ? [`by=${s.by}`] : []), ...(s.period !== 'all' ? [`period=${s.period}`] : []),
    ...(s.from !== firstRowOf(s.by) ? [`from=${s.from}`] : []),
    ...(s.by === 'kills' && s.weapon ? [`weapon=${encodeURIComponent(s.weapon)}`] : []),
    ...(s.by === 'clans' && s.sort !== undefined && s.sort !== 'score' ? [`sort=${s.sort}`] : [])];
  return parts.length === 0 ? '' : `?${parts.join('&')}`;
}

/** A mounted page and the handle that takes it down (its listeners gone, the pad loop stopped, a late answer dropped). */
export interface LeaderboardMount { root: HTMLElement; dispose: () => void }

/** The `/leaderboard` page: its whole document body. */
export function leaderboardPage(deps: LeaderboardDeps = {}): HTMLElement {
  return buildLeaderboard(deps).root;
}

/** The page put in `host` (its children replaced), with a dispose handle. */
export function mountLeaderboard(host: Element, deps: LeaderboardDeps = {}): LeaderboardMount {
  const m = buildLeaderboard(deps);
  host.replaceChildren(m.root);
  return m;
}

const railIndex = (by: RailBy): number => Math.max(0, RAIL.findIndex((b) => b.by === by));

function buildLeaderboard(deps: LeaderboardDeps): LeaderboardMount {
  const api = ladderClient(deps.fetchJson ?? defaultLadderFetch, LEADERBOARD_API_ADAPTATION);
  const base = deps.base ?? import.meta.env.BASE_URL ?? '/';
  const now = deps.now ?? Date.now;
  const where = deps.location ?? (typeof window === 'undefined' ? null : window.location);
  const history = deps.history ?? (typeof window === 'undefined' ? null : window.history);
  const openHref = deps.open ?? ((href: string): void => { window.location.assign(href); });
  const wide = deps.wide ?? ((): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1200px)').matches);
  const state: State = { ...stateOf(where?.search ?? ''), mark: null };
  let data: Data | null = null;
  let clanData: ClanData | null = null;
  let items: (CardRow | BoardRow | ClanRow)[] = [];
  let focus: FocusState = { ...FOCUS_START, rail: railIndex(state.by) };
  let asked = 0;
  let disposed = false;
  let refocus: Refocus = null;
  let weaponList = '';

  // LATER 1798 2c: `sp`, the stats pages' one look (../site/statsPage.css: the tokens, the sky, the header, the sheet)
  const root = el('div', 'lb sp');
  root.dataset['page'] = 'leaderboard';
  const skip = el('a', 's2u-skip', 'Skip to the board');
  skip.href = '#lb-main';
  const app = el('div', 'sp-app');
  root.append(skip, hidden(el('div', 'sp-sky')), app);

  // the header: the eyebrow with the way back to the site, the title on its gold trim, the period pill, the lamp
  const top = el('header', 'sp-top');
  const home = el('a', 'sp-home');
  home.href = base;
  home.append(iconEl(document, 'play', 'sp-ico'), el('span', '', 'Play'));
  const eyebrow = el('div', 'sp-eyebrow');
  eyebrow.append(home, el('span', '', 'SOCOM II Legacy'));
  const h1 = el('h1', '', 'Leaderboards');
  h1.append(hidden(el('span', 'sp-trim')));
  const titleBox = el('div');
  titleBox.append(eyebrow, h1);
  const periodBox = el('div', 'lb-period');
  periodBox.setAttribute('role', 'radiogroup');
  periodBox.setAttribute('aria-label', 'Period');
  periodBox.append(hidden(padButtonEl(document, 'triangle', 'lb-pad lb-pk')));
  const periodButtons = PERIODS.map(({ period, label }) => {
    const b = button('', () => void go({ period, from: firstRowOf(state.by), mark: null }, 'push'), label);
    b.setAttribute('role', 'radio');
    b.dataset['period'] = period;
    periodBox.append(b);
    return b;
  });
  periodBox.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = PERIODS.findIndex((p) => p.period === state.period);
    const next = PERIODS[(i + (e.key === 'ArrowRight' ? 1 : PERIODS.length - 1)) % PERIODS.length]!;
    periodButtons[PERIODS.indexOf(next)]!.focus();
    void go({ period: next.period, from: firstRowOf(state.by), mark: null }, 'push');
  });
  const lamp = el('div', 'lb-lamp');
  lamp.setAttribute('role', 'status');
  lamp.setAttribute('aria-live', 'polite');
  const lampText = el('span');
  lamp.append(hidden(el('i')), lampText);
  const topR = el('div', 'sp-top-r');
  topR.append(periodBox, lamp);
  top.append(titleBox, topR);

  // the stage: the rail, the sheet, the detail card
  const stage = el('div', 'lb-stage');
  const rail = makeRail((by) => void go({ by, weapon: null, from: firstRowOf(by), mark: null }, 'push'));
  const sheet = el('main', 'lb-sheet sp-sheet');
  sheet.id = 'lb-main';
  sheet.tabIndex = -1;
  sheet.setAttribute('aria-labelledby', 'lb-board-title');
  const shHead = el('div', 'lb-sh-head');
  const shEyebrow = el('div', 'lb-sh-eyebrow');
  const shTitle = el('h2', 'lb-sh-title');
  shTitle.id = 'lb-board-title';
  const shTitleText = el('span');
  shTitle.append(shTitleText, hidden(el('span', 'sp-trim')));
  const chip = el('span', 'sp-chip');
  const shCount = el('span', 'lb-sh-n sp-num');
  const shMeta = el('div', 'lb-sh-meta');
  shMeta.append(chip, shCount);
  const shTitles = el('div');
  shTitles.append(shEyebrow, shTitle, shMeta);
  const tools = el('div', 'lb-tools');
  const weaponField = el('div', 'lb-field lb-weapon');
  const weaponSelect = el('select');
  weaponSelect.id = 'lb-weapon-name';
  const weaponLabel = el('label', 'lb-lbl', 'Weapon');
  weaponLabel.htmlFor = weaponSelect.id;
  const allWeapons = el('option', '', 'All weapons');
  allWeapons.value = '';
  weaponSelect.append(allWeapons);
  weaponField.append(weaponLabel, weaponSelect);
  weaponSelect.addEventListener('change', () => {
    void go({ weapon: weaponSelect.value === '' ? null : weaponSelect.value, from: LEADERBOARD_FIRST_ROW_ADAPTATION, mark: null }, 'push');
  });
  const find = el('form', 'lb-field lb-find');
  find.setAttribute('role', 'search');
  const findInput = el('input');
  findInput.type = 'search';
  findInput.name = 'name';
  findInput.id = 'lb-find-name';
  findInput.autocomplete = 'off';
  findInput.spellcheck = false;
  findInput.placeholder = 'Find a player';
  findInput.setAttribute('enterkeyhint', 'go');
  const findLabel = el('label', 's2u-visually-hidden', 'Find a player');
  findLabel.htmlFor = findInput.id;
  find.append(hidden(padButtonEl(document, 'square', 'lb-pad')), findLabel, findInput);
  tools.append(weaponField, find);
  shHead.append(shTitles, tools);
  const findOut = el('div', 'lb-find-out');
  const findMsg = el('p', 'lb-find-msg');
  findMsg.setAttribute('role', 'status');
  findOut.append(findMsg);
  const weaponMsg = el('p', 'lb-weapon-msg');
  weaponMsg.setAttribute('role', 'status');
  const banner = el('div', 'lb-banner');
  const body = el('div', 'lb-body');
  sheet.append(shHead, findOut, weaponMsg, banner, body);
  const card = el('aside', 'lb-detail');
  card.setAttribute('aria-label', 'Focused player');   // no aria-live: rebuilt on every move, the focused row is announced by focus itself
  stage.append(rail.root, sheet, card);
  // LATER 1891: the footer's one line, the release the page was built from (the project shell's `footerLine('release')`)
  const foot = el('footer', 'lb-foot', footerLine('release'));
  app.append(top, stage, foot);
  root.append(prompt((b) => press(b)));

  // ---- the address ----
  const writeAddress = (write: 'push' | 'replace' | null): void => {
    if (!write || !history || !where) return;
    const url = `${where.pathname}${queryOf(state)}`;
    if (write === 'push') history.pushState(null, '', url); else history.replaceState(null, '', url);
  };
  /** Asks the board the state names; `write` puts the state in the address (a new entry for a board or period, else in place). */
  const go = (next: Partial<State>, write: 'push' | 'replace' | null = null, how: Refocus = null): Promise<void> => {
    Object.assign(state, next);
    if (state.by !== 'kills') state.weapon = null;
    if (state.by !== 'clans') state.sort = 'score';   // LATER 1894: the sort is the Clans tab's
    focus = { ...focus, rail: railIndex(state.by) };
    if (how) refocus = how;
    weaponMsg.textContent = '';
    writeAddress(write);
    return load();
  };

  // ---- painting ----
  // the players' view (the Clans tab draws no card, podium or detail: its `by` here is Score's, never shown)
  const view = () => ({ by: state.by === 'clans' ? 'score' as BoardBy : state.by, period: state.period, weapon: data?.page.weapon ?? null, mark: state.mark });
  const shown = (): { at: number } | null => (state.by === 'clans' ? clanData : data);

  const paintLamp = (s: 'loading' | 'error' | 'ready'): void => {
    const ans = shown();
    if (s !== 'ready' || !ans) {
      lamp.dataset['s'] = s;
      lampText.textContent = s === 'loading' ? 'Loading' : 'No answer';
      lamp.removeAttribute('title');
      return;
    }
    const age = now() - ans.at;
    const stale = age > LEADERBOARD_STALE_AFTER_ADAPTATION;
    lamp.dataset['s'] = stale ? 'stale' : 'ready';
    lampText.textContent = stale ? `Stale · ${ago(age)}` : `Updated ${ago(age)}`;
    lamp.title = new Date(ans.at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  };

  const paintHead = (): void => {
    const i = railIndex(state.by);
    shEyebrow.textContent = `Board ${String(i + 1).padStart(2, '0')} / ${RAIL.length} · ${periodLabel(state.period)}`;
    shTitleText.textContent = state.weapon !== null ? `${railOf(state.by).label} · ${state.weapon}` : railOf(state.by).label;
    // LATER 1894 (cx-clans 3): the Clans tab's chip by the sort central answered (an older central's: Score)
    const game = isGameRanking(state.by, state.period, state.weapon, clanData?.page?.by ?? 'score');
    chip.textContent = game ? 'Game ranking' : 'Ours';
    chip.classList.toggle('is-game', game);
    const page = data?.page ?? null;
    if (state.by === 'clans') {
      // LATER 1798 stage 6: the Clans tab -- how many, and the page
      const cp = clanData?.page ?? null;
      const starts = cp ? pageStarts(cp.total, LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION) : [];
      const at = cp ? Math.max(0, starts.indexOf(cp.from)) : 0;
      // LATER 1894: under W or W/L, W/L's clan-match minimum, whose clans they are and (all time) since when -- by the
      // sort central ANSWERED (the review's item 1: an older central ignores by= and answers Score); not clan-against-clan
      // wars: what counts is a match with 2+ current members on one side (central's BOARD_CLAN_WIN_LOSS_ADAPTATION)
      const answered = cp?.by ?? 'score';
      const sorted = answered !== 'score';
      const since = sorted && state.period === 'all' ? sinceText(cp?.winsSince) : null;
      shCount.textContent = cp ? [`${int(cp.total)} ranked`, ...(starts.length > 1 ? [`page ${at + 1} of ${starts.length}`] : []),
        ...(answered === 'wl' ? [`${int(cp.qualifier ?? LEADERBOARD_CLAN_MIN_WL_GAMES_ADAPTATION)}+ matches played as a clan`] : []),
        ...(sorted ? [`matches with ${int(LEADERBOARD_CLAN_MATCH_MIN_MEMBERS_ADAPTATION)}+ members on one side`, 'current members'] : []),
        ...(since ? [since] : [])].join(' · ') : '';
    } else if (page && page.by === state.by) {
      const starts = pageStarts(page.total);
      const at = Math.max(0, starts.indexOf(page.from));
      const q = page.qualifier ?? data?.leaders.qualifier ?? LEADERBOARD_MIN_KILLS_ADAPTATION;
      // LATER 1798 stage 6: W/L's qualifier, and on the Wins and W/L boards all time's "since" (labels and figures only);
      // the seat-boards review, item 3: the same label for when assists (`assistsSince`, all time) and a weapon's kills
      // (`weaponSince`) began being counted, as the page before 2b said
      const since = (state.by === 'wins' || state.by === 'wl') && state.period === 'all' ? sinceText(page.winsSince)
        : state.by === 'assists' && state.period === 'all' ? sinceText(page.assistsSince)
          : state.by === 'kills' && page.weapon ? sinceText(page.weaponSince ?? data?.weapons?.weaponSince) : null;
      shCount.textContent = [`${int(page.total)} ranked`, ...(starts.length > 1 ? [`page ${at + 1} of ${starts.length}`] : []), ...(isRatio(state.by) ? [`min. ${int(q)} kills`] : []),
        ...(state.by === 'wl' ? [`${int(page.qualifier ?? LEADERBOARD_MIN_WL_GAMES_ADAPTATION)}+ games`] : []), ...(since ? [since] : [])].join(' · ');
    } else shCount.textContent = '';
    rail.paint(state.by, data?.leaders ?? null);
    promptSquare(root, state.by === 'clans');   // LATER 1894: Square is Sort on the Clans tab
    for (const b of periodButtons) {
      b.setAttribute('aria-checked', String(b.dataset['period'] === state.period));
    }
    // the kills board's weapon: the period's list, rebuilt only when it changes (a focused select keeps its place)
    weaponField.hidden = state.by !== 'kills';
    const listed = state.by === 'kills' ? data?.weapons?.weapons ?? [] : [];
    const shown: { weapon: string; kills: number | null }[] = state.weapon !== null && !listed.some((w) => w.weapon === state.weapon) ? [...listed, { weapon: state.weapon, kills: null }] : listed;
    const key = JSON.stringify(shown);
    if (key !== weaponList) {
      weaponList = key;
      weaponSelect.replaceChildren(allWeapons, ...shown.map((w) => {
        const opt = el('option', '', w.kills === null ? w.weapon : `${w.weapon} · ${int(w.kills)}`);
        opt.value = w.weapon;
        return opt;
      }));
    }
    weaponSelect.value = state.weapon ?? '';
  };

  const itemEls = (): HTMLElement[] => [...body.querySelectorAll<HTMLElement>('[data-item]')];

  /** Draws the focus (the item, its open card, the detail); `move` puts the keyboard there too. */
  const paintFocus = (move: boolean): void => {
    const els = itemEls();
    const row = els.length === 0 ? 0 : Math.max(0, Math.min(els.length - 1, focus.row));
    els.forEach((e, i) => {
      const on = i === row;
      e.classList.toggle('is-focus', on);
      e.classList.toggle('is-open', on && focus.card);
      e.tabIndex = on ? 0 : -1;
    });
    root.classList.toggle('is-card-open', focus.card);
    card.replaceChildren(...detail(state.by === 'clans' ? null : (items[row] as BoardRow | undefined) ?? null, view()));
    if (move) moveFocus();
  };
  const scrollTo = (e: Element): void => {
    if (typeof (e as HTMLElement).scrollIntoView === 'function') (e as HTMLElement).scrollIntoView({ block: 'nearest' });
  };
  const moveFocus = (): void => {
    if (focus.region === 'rail') { rail.buttons[focus.rail]?.focus(); return; }
    const target = itemEls()[focus.row];
    if (focus.region === 'card' && wide()) {
      const open = card.querySelector<HTMLElement>('a.lb-d-open');
      if (open) { open.focus({ preventScroll: true }); return; }
    }
    if (target) { target.focus({ preventScroll: true }); scrollTo(target); }
  };

  /** The stale chip over the shown answer, by its age now (the seat-boards review, item 4: repainted by the tick too). */
  const paintStale = (): void => {
    banner.replaceChildren();
    const ans = shown();
    if (!ans) return;
    const age = now() - ans.at;
    if (age > LEADERBOARD_STALE_AFTER_ADAPTATION) banner.append(staleChip(ago(age), () => void load()));
  };

  /** LATER 1798 stage 6: the Clans tab's sheet -- its list from No. 1 and the pager, or one line when no clan is ranked. */
  const paintClans = (): void => {
    if (!clanData) return;
    const { page } = clanData;
    body.dataset['lbState'] = 'ready';
    body.removeAttribute('aria-busy');
    paintStale();
    items = [...page.rows];
    if (page.total === 0 || page.rows.length === 0) {
      // LATER 1894: a week or a day with no clan offers all time, as the players' boards do; an empty W or W/L sort
      // offers Score back first (the review's item 2: the head that asked it is gone with the table)
      const answered = page.by ?? 'score';
      const none = answered === 'wl' ? `No clan has played ${int(page.qualifier ?? LEADERBOARD_CLAN_MIN_WL_GAMES_ADAPTATION)} matches as a clan yet` : 'No clans ranked yet';
      const toScore = { label: 'Score', ghost: true, onClick: () => void go({ sort: 'score', from: LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION, mark: null }, 'push') };
      body.replaceChildren(statePanel(none, answered !== 'score' ? toScore : state.period === 'all' ? null : { label: 'All time', ghost: true, onClick: () => void go({ period: 'all', from: LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION, mark: null }, 'push') }));
      return;
    }
    const starts = pageStarts(page.total, LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION);
    const last = page.rows[page.rows.length - 1]!.pos;
    body.replaceChildren(clanList(page.rows, `Clans, ${periodLabel(state.period)}`, page.by ?? 'score',
      (sort, c) => void go({ sort, from: LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION, mark: null }, 'push', { kind: 'col', c })),
      pager(page.total, page.from, last, (from, label2) => void go({ from, mark: null }, 'replace', { kind: 'page', label: label2 }), starts));
  };

  const paintBody = (): void => {
    if (state.by === 'clans') { paintClans(); return; }
    if (!data) return;
    const { page, top: cards } = data;
    const v = view();
    body.dataset['lbState'] = 'ready';
    body.removeAttribute('aria-busy');
    paintStale();
    if (page.total === 0) {
      const q = page.qualifier ?? data.leaders.qualifier ?? LEADERBOARD_MIN_KILLS_ADAPTATION;
      const title = v.weapon !== null ? `No ${v.weapon} kills yet` : isRatio(state.by) ? `No one has ${int(q)} kills yet`
        : state.by === 'wl' ? `No one has ${int(page.qualifier ?? LEADERBOARD_MIN_WL_GAMES_ADAPTATION)} games yet` : 'No one ranked yet';
      items = [];
      body.replaceChildren(statePanel(title, state.period === 'all' ? null : { label: 'All time', ghost: true, onClick: () => void go({ period: 'all', from: LEADERBOARD_FIRST_ROW_ADAPTATION, mark: null }, 'push') }));
      return;
    }
    const firstPage = page.from === LEADERBOARD_FIRST_ROW_ADAPTATION;
    const shownCards = firstPage ? cards.slice(0, Math.min(LEADERBOARD_TOP_CARDS_ADAPTATION, page.total)) : [];
    items = [...shownCards, ...page.rows];
    const parts: HTMLElement[] = [];
    if (shownCards.length > 0) parts.push(podium(shownCards, v, 0));
    if (page.rows.length === 0) {
      parts.push(el('p', 'sp-none', `No one past No. ${LEADERBOARD_FIRST_ROW_ADAPTATION - 1}`));
    } else {
      const label = `${railOf(state.by).label}, ${periodLabel(state.period)}`;
      parts.push(list(page.rows, { ...v, label }, (by, c) => void go({ by, weapon: null, from: LEADERBOARD_FIRST_ROW_ADAPTATION, mark: null }, 'push', { kind: 'col', c }), shownCards.length));
      const last = page.rows[page.rows.length - 1]!.pos;
      parts.push(pager(page.total, page.from, last, (from, label2) => void go({ from, mark: null }, 'replace', { kind: 'page', label: label2 })));
    }
    body.replaceChildren(...parts);
  };

  const paintError = (): void => {
    body.dataset['lbState'] = 'error';
    body.removeAttribute('aria-busy');
    banner.replaceChildren();
    items = [];
    body.replaceChildren(statePanel('Board not loaded', { label: 'Retry', onClick: () => void load() }, 'error'));
    card.replaceChildren(...detail(null, view()));
    paintLamp('error');
  };

  // the seat-boards review, item 4: the lamp's age and the stale chip are repainted each minute, not only with an answer
  // (a page left open goes stale past LEADERBOARD_STALE_AFTER_ADAPTATION); only over a shown answer. LATER 1895: started
  // at the first ready answer (never idle before one), one at most, cleared by dispose.
  let tick: ReturnType<typeof setInterval> | null = null;
  const startTick = (): void => {
    if (tick !== null || disposed) return;
    tick = setInterval(() => {
      if (disposed || body.dataset['lbState'] !== 'ready' || lamp.dataset['s'] === 'loading') return;
      paintLamp('ready');
      paintStale();
    }, LEADERBOARD_TICK_ADAPTATION);
  };

  /** The keyboard back on the control it pressed, now drawn anew. */
  const restoreFocus = (): void => {
    const how = refocus;
    refocus = null;
    if (!how) return;
    if (how.kind === 'item') { moveFocus(); return; }
    let target: HTMLElement | null = null;
    if (how.kind === 'page') {
      const b = body.querySelector<HTMLButtonElement>(`.lb-pager button[aria-label="${how.label}"]`);
      target = b && !b.disabled ? b : body.querySelector('.lb-pager button[aria-current="page"]');
    } else target = body.querySelector(`.lb-lh [data-c="${how.c}"] button`) ?? body.querySelector(`.lb-lh [data-c="${how.c}"]`);
    target?.focus({ preventScroll: true });
  };

  /**
   * LATER 1892: a page answer with no rows over a board that has some (a bookmarked page that emptied) -- the board's last
   * page asked instead, the address put right in place (no new entry) and nothing said. True when it went; never twice for
   * the same start (a last page that is itself empty is drawn as it is).
   */
  const toLastPage = (total: number, rows: number, first: number): boolean => {
    if (rows > 0 || total <= 0) return false;
    const last = pageStarts(total, first).at(-1) ?? first;
    if (last === state.from) return false;
    void go({ from: last, mark: null }, 'replace');
    return true;
  };

  /** LATER 1798 stage 6: the Clans tab's ask -- a page of `/api/ladder/clans`; `mine` the ask's number. */
  async function loadClans(mine: number): Promise<void> {
    try {
      const page = await api.clans({ from: state.from, count: LEADERBOARD_PAGE_SIZE_ADAPTATION, period: state.period, by: state.sort });   // LATER 1894
      if (mine !== asked || disposed) return;
      if (toLastPage(page.total, page.rows.length, LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION)) return;
      clanData = { page, at: now() };
      paintHead();
      paintLamp('ready');
      startTick();
      paintBody();
      focus = { ...focus, region: 'list', row: 0, card: false };
      paintFocus(false);
      restoreFocus();
    } catch {
      if (mine !== asked || disposed) return;
      refocus = null;
      paintHead();
      paintError();
    }
  }

  async function load(): Promise<void> {
    if (disposed) return;
    const mine = ++asked;
    paintHead();
    paintLamp('loading');
    if (data || clanData) body.setAttribute('aria-busy', 'true');
    if (state.by === 'clans') { await loadClans(mine); return; }
    const { period: p, from } = state;
    const by: BoardBy = state.by;
    try {
      // the kills board's weapons; a weapon the period does not list falls back to all weapons, said, the address put
      // right in place. A failed list checks nothing: the weapon is kept and its board asked (central decides).
      const weaponsAsk: Promise<WeaponsAnswer | 'failed' | null> = by === 'kills' ? api.weapons(p).catch(() => 'failed' as const) : Promise.resolve(null);
      if (state.weapon !== null) {
        const listedNow = await weaponsAsk;
        if (mine !== asked) return;
        if (listedNow !== 'failed' && !listedNow?.weapons.some((w) => w.weapon === state.weapon)) {
          state.weapon = null;
          weaponMsg.textContent = LEADERBOARD_UNKNOWN_WEAPON_ADAPTATION;
          writeAddress('replace');
        }
      }
      const w = state.weapon;
      const firstPage = from === LEADERBOARD_FIRST_ROW_ADAPTATION;
      const [leaders, page, top, weapons] = await Promise.all([
        api.leaders(p),
        api.board({ by, period: p, from, count: LEADERBOARD_PAGE_SIZE_ADAPTATION, weapon: w }),
        by === 'score' || !firstPage ? Promise.resolve(null) : api.board({ by, period: p, from: 1, count: LEADERBOARD_TOP_CARDS_ADAPTATION, weapon: w }),
        weaponsAsk.then((l) => (l === 'failed' ? null : l)),
      ]);
      if (mine !== asked || disposed) return;
      if (toLastPage(page.total, page.rows.length, LEADERBOARD_FIRST_ROW_ADAPTATION)) return;
      const maps = new Map(leaders.top3.map((r) => [r.name, r] as const));
      const cards: CardRow[] = top === null
        ? leaders.top3.map((r) => ({ ...r, topMapName: r.topMapName ?? null }))
        : top.rows.map((r) => {
          // DAY-STILLS: the variant goes with whichever row named the top map
          const v = r.topMap ? r.topMapVariant : maps.get(r.name)?.topMap ? maps.get(r.name)?.topMapVariant : undefined;
          return { ...r, topMap: r.topMap ?? maps.get(r.name)?.topMap ?? null, topMapName: r.topMapName ?? maps.get(r.name)?.topMapName ?? null, ...(v ? { topMapVariant: v } : {}) };
        });
      data = { leaders, page, top: cards, at: page.at ?? now(), weapons };
      paintHead();
      paintLamp('ready');
      startTick();
      paintBody();
      const markAt = state.mark === null ? -1 : items.findIndex((r) => r.pos === state.mark);
      focus = { ...focus, region: 'list', row: Math.max(0, markAt), card: false };
      paintFocus(false);
      if (markAt >= 0) refocus = { kind: 'item' };
      restoreFocus();
    } catch {
      if (mine !== asked || disposed) return;
      refocus = null;
      paintHead();
      paintError();
    }
  }

  // ---- find ----
  find.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = findInput.value.trim();
    if (!name) return;
    findMsg.textContent = '';
    findOut.querySelector('.lb-find-link')?.remove();
    void api.find(name).then(async (f) => {
      if (disposed) return;
      if (f === null) {
        findMsg.textContent = 'No ranked player';
        // LCM-19: "." and ".." have no page any URL reaches (`hasPlayerPage`): the line alone
        if (hasPlayerPage(name)) {
          const a = el('a', 'lb-find-link', 'Player page');
          a.href = playerHref(name);
          findOut.append(a);
        }
        return;
      }
      const pos = f.pos;
      await go({ by: 'score', period: 'all', weapon: null, from: pageFromForPos(pos), mark: pos }, 'push');
      if (disposed) return;
      // the seat-boards review, item 5: the line only over a board that came; a failed one says its own error
      const found = items.find((r) => r.pos === pos);
      findMsg.textContent = body.dataset['lbState'] === 'ready' ? `${found?.name ?? name} · No. ${int(pos)}` : '';
    }).catch(() => { findMsg.textContent = 'Find did not answer'; });
  });

  // ---- input: the focus model's buttons from the keys, the pads and the prompt bar ----
  function press(b: BoardButton): void {
    if (disposed) return;
    if (b === 'cross' && focus.region === 'card') {
      const r = items[focus.row];
      if (r && state.by !== 'clans' && hasPlayerPage(r.name)) openHref(playerHref(r.name));   // a clan has no record page
      return;
    }
    const { state: next, effect } = step(focus, b, { rails: RAIL.length, rows: items.length });
    focus = next;
    switch (effect.kind) {
      case 'board':
        void go({ by: RAIL[effect.rail]!.by, weapon: null, from: firstRowOf(RAIL[effect.rail]!.by), mark: null }, 'push', { kind: 'item' });
        return;
      case 'page': {
        const starts = state.by === 'clans' ? pageStarts(clanData?.page.total ?? 0, LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION) : pageStarts(data?.page.total ?? 0);
        const i = starts.indexOf(state.from) + effect.delta;
        if (i >= 0 && i < starts.length) void go({ from: starts[i]!, mark: null }, 'replace', { kind: 'item' });
        else paintFocus(true);
        return;
      }
      case 'period': {
        const i = PERIODS.findIndex((x) => x.period === state.period);
        void go({ period: PERIODS[(i + 1) % PERIODS.length]!.period, from: firstRowOf(state.by), mark: null }, 'push', { kind: 'item' });
        return;
      }
      case 'find':
        // LATER 1894: on the Clans tab Square walks the sorts (Score, W, W/L) from No. 1
        if (state.by === 'clans') { void go({ sort: nextClanSort(state.sort), from: LEADERBOARD_CLANS_FIRST_ROW_ADAPTATION, mark: null }, 'push', { kind: 'item' }); return; }
        findInput.focus();
        findInput.select();
        return;
      // LATER 2047 (R550 (i)): Circle on the rail leaves for the launcher's Online tab (`console/routes.ts`: `<base>online`),
      // where the leaderboard's row is; a plain navigation.
      case 'leave':
        openHref(`${base}online`);
        return;
      default:
        paintFocus(true);
    }
  }

  /** Where the moving buttons are the board's: nothing focused, the rail, an item, the detail card, the prompt bar. */
  const isOurs = (t: EventTarget | null): boolean => {
    const e = t as HTMLElement | null;
    if (!e || e === document.body || e === document.documentElement || (e as unknown) === document || e === root || e === sheet) return true;
    if (typeof e.closest !== 'function' || !root.contains(e)) return false;
    return e.closest('.lb-rail, [data-item], .lb-detail, .lb-prompt') !== null;
  };

  root.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement;
    const item = t.closest<HTMLElement>('[data-item]');
    if (item && body.contains(item)) {
      const i = Number(item.dataset['item']);
      if (focus.region === 'card' && i === focus.row) return;
      if (focus.region !== 'list' || i !== focus.row) { focus = { ...focus, region: 'list', row: i, card: false }; paintFocus(false); }
      return;
    }
    const r = t.closest<HTMLElement>('.lb-rail button[data-rail]');
    if (r) focus = { ...focus, region: 'rail', rail: Number(r.dataset['rail']), card: false };
  });
  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const item = t.closest<HTMLElement>('[data-item]');
    if (!item || t.closest('a, button')) return;
    focus = { ...focus, region: 'list', row: Number(item.dataset['item']), card: false };
    paintFocus(false);
    item.focus({ preventScroll: true });
  });

  const keySource = deps.keys === undefined ? (typeof document === 'undefined' ? null : document) : deps.keys;
  const unbindKeys = keySource ? bindKeys(keySource, press, isOurs, () => root.isConnected) : () => {};
  const padSource = deps.pads === undefined ? browserPads() : deps.pads;
  const unbindPads = padSource ? bindPads(padSource, press) : () => {};

  // Back and Forward undo a board, a period, a page or a weapon
  const events = deps.events ?? (typeof window === 'undefined' ? null : window);
  const onPopState = (): void => {
    if (!where || disposed) return;
    Object.assign(state, stateOf(where.search), { mark: null });
    weaponMsg.textContent = '';
    void load();
  };
  events?.addEventListener('popstate', onPopState);

  body.dataset['lbState'] = 'loading';
  body.replaceChildren(...skeleton());
  card.replaceChildren(...detail(null, view()));
  void load();
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    asked++;
    if (tick !== null) clearInterval(tick);
    tick = null;
    events?.removeEventListener?.('popstate', onPopState);
    unbindKeys();
    unbindPads();
    root.remove();
  };
  return { root, dispose };
}
