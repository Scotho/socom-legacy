import type { PageResponse } from './matchPage';
import { playerIdent } from './site/playerLink';
import { easternTime, element, siteTitle } from './projectSite/components';
import { accText, hsText, int, kdText, stillUrl } from './site/statFormat';
import {
  bars, crumbs, failLine, failPanel, fig, hidden, isMapStem, loadLine, sheetOf, siteBase, statsFrame, withSlash,
} from './leaderboard/dom';
import { bindStatsNav } from './leaderboard/statsNav';

/**
 * LCM-12 (the LCM plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; LCM.R10, LCM.R11): the player page
 * `/player/<name>`, drawn from central's `/api/stats/player/<name>` (the career record, `statsApiHttp.ts`
 * `publicPlayer`), `/matches?limit&before` (the player's matches, newest first, an opaque cursor), `/weapons` (kills by
 * weapon) and `/maps` (a count of ended public matches per map). The owner's words (LCM.R10): "a /player/name page that
 * shows their career stats, their rating, and their recent matches allowing you to view them etc in the style of the
 * pages we discussed today". Its content: the head on the most-played map's still; the identity block (the game's medal,
 * the clan tag, the name, LCM.R11); the ladder position and the score; the career (the nine W43 stats, deaths and games);
 * recent matches paged, each opening `/match/<id>`; kills by weapon; maps played.
 *
 * **LATER 1798 stage 2c** (the owner, 2026-11-29: "make sure the subpages match the theme, and we lean towards less
 * wordyness and a clean visual display"): its own document (`leaderboard/player/index.html`, entry `./player/main.ts`) in
 * the board's console look (`./site/statsPage.css`, the `.sp` root): the sky, the board's header (the way back to Play
 * and the Leaderboard, the big title on its gold trim), the record as a stat grid (W, L and W/L first where central serves
 * them), the recent matches as the board's list rows, the weapons and maps as bars; labels and numbers, one short line a
 * state. The keyboard and a pad move through the recent matches in the board's grammar (`./leaderboard/statsNav.ts`).
 *
 * Product track (OT.R53): a browser adaptation with no original -- the game has no web pages. It imports the board's DOM
 * helpers, the name helper and the figure formatters: nothing of the launcher or the game. Every string by `textContent`.
 */

/** An adaptation: the matches a page of the recent matches asks for (`limit`; central clamps 1..50). */
export const PLAYER_PAGE_MATCHES_LIMIT_ADAPTATION = 10;

/** An adaptation: the most rows the kills-by-weapon and maps-played sheets draw (most first; the rest left out). */
export const PLAYER_PAGE_BARS_MAX_ADAPTATION = 8;

/** An adaptation: central's player routes, at the site's origin (nginx proxies `/api/stats/`). */
export const PLAYER_PAGE_API_ADAPTATION = '/api/stats/player/' as const;

/** LCM-16: the page's address segment, `@s2u/ui` `PLAYER_PAGE_SEGMENT` written here (held equal by the test), as `playerLink.ts` does. */
export const PLAYER_PAGE_SEGMENT_ADAPTATION = 'player' as const;

/** LCM-16: a recent match's link prefix, the match page's address (`@s2u/ui` `MATCH_PAGE_SEGMENT` between slashes, root-relative). */
const MATCH_HREF_PREFIX_ADAPTATION = '/match/';

/** `/api/stats/player/<name>`'s JSON, the fields the page reads (`publicPlayer`, `PUBLIC_PLAYER_ORDER`). */
export interface PlayerCareer {
  name: string; kills: number; respawnKills: number; plants: number; defuses: number; rescues: number; timePlayed: number; hitPct: number; kd: number;
  hsPct: number; timePlayedText: string; deaths: number; games: number; rating: number; clanTag: string;
  ladder: { position: number; total: number; rating: number; medal: number } | null;
  /** LATER 1798 2c: W, L and W/L where central serves them (the board's rows carry them, stage 6); absent today. */
  wins?: number; losses?: number; wl?: number;
}
/**
 * One row of `/matches`: the match's header and the player's seat. Assists everywhere (gap D): `assistsTracked`, whether
 * the match's `assists` are counts (central's STATS_ASSISTS_TRACKED_ADAPTATION; absent from an older central, read as not).
 */
export interface PlayerMatchRow {
  match: {
    id: string; map: string | null; mapName: string | null; mode: string | null; startedAt: number; endedAt: number | null; counted: boolean; assistsTracked?: boolean;
    /** DAY-VARIANT-STATS: the match's variant (`day`), absent for a plain match; DAY-STILLS-2 asks its still. */
    variant?: string;
  };
  player: { kills: number; deaths: number; score: number; roundsWon: number; roundsLost: number; assists?: number };
}
interface MatchesAnswer { matches: PlayerMatchRow[]; next?: string }
interface WeaponsAnswer { weapons: { weapon: string; kills: number }[] }
interface MapsAnswer { maps: { map: string; variant?: string; mapName: string | null; matches: number }[] }

/** The name `/player/<name>` names under `base` (one segment, decoded), or null for any other path. */
export function playerPageNameOf(pathname: string, base = '/'): string | null {
  const b = withSlash(base);
  if (!pathname.startsWith(b)) return null;
  const parts = pathname.slice(b.length).split('/').filter((p) => p !== '');
  if (parts.length !== 2 || parts[0] !== PLAYER_PAGE_SEGMENT_ADAPTATION) return null;
  try { return decodeURIComponent(parts[1]!); } catch { return null; }
}

/** `/matches`' URL for a page: the first (`before` null), or the one after the cursor `before`. */
export function playerMatchesUrl(name: string, before: string | null): string {
  const first = `${PLAYER_PAGE_API_ADAPTATION}${encodeURIComponent(name)}/matches?limit=${PLAYER_PAGE_MATCHES_LIMIT_ADAPTATION}`;
  return before === null ? first : `${first}&before=${encodeURIComponent(before)}`;
}

// ---- drawing ----------------------------------------------------------------------------------------------------------

/**
 * A map code's still (`/api/maps/<STEM>/still.png`, LCM-9), or null. DAY-STILLS-2 (a browser adaptation: the original has
 * no Day maps): a variant asks `/api/maps/<STEM>/<variant>/still.png` (central falls back to the night still for a variant
 * with none); a word off the route's form is left out of the path.
 */
const stillOf = (map: string | null, variant?: string | null): string | null => (isMapStem(map)
  ? stillUrl('/api/', map, variant && /^[a-z]{1,16}$/.test(variant) ? variant : undefined) : null);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * A recent match as one of the board's list rows (a link): the map's still, the map and its line, the result, K / D and
 * score; its name one sentence. Assists everywhere (gap D): K / D / A where the match's assists are counts
 * (`assistsTracked`); else K / D, never a 0.
 */
function matchRowOf(r: PlayerMatchRow): HTMLElement {
  const m = r.match;
  const p = r.player;
  const a = element('a', 'sp-mrow');
  a.href = `${MATCH_HREF_PREFIX_ADAPTATION}${encodeURIComponent(m.id)}`;
  a.dataset['spItem'] = '';
  const thumb = hidden(element('span', 'sp-still sp-mrow-still'));
  const still = stillOf(m.map, m.variant);   // DAY-STILLS-2: the row's variant's still
  if (still) thumb.style.setProperty('--sp-still', `url("${still}")`);   // the stylesheet draws it: no inline background
  else thumb.classList.toggle('is-ink', true);
  const map = m.mapName ?? m.map ?? 'Unknown map';
  const when = easternTime(m.startedAt, 'date-time');
  const sub = [m.mode ?? '', when, ...(m.endedAt !== null ? [`${Math.max(1, Math.round((m.endedAt - m.startedAt) / 60_000))} min`] : [])].filter((x) => x !== '');
  const words = element('span', 'sp-mrow-text');
  words.append(element('span', 'sp-mrow-map', map), element('span', 'sp-mrow-sub', sub.join(' · ')));
  const word = p.roundsWon + p.roundsLost === 0 ? '' : p.roundsWon > p.roundsLost ? 'Win' : p.roundsWon < p.roundsLost ? 'Loss' : 'Draw';
  const result = word ? fig(word, `${p.roundsWon}–${p.roundsLost}`, 'sp-mrow-res') : element('span', 'sp-fig sp-mrow-res');
  if (word) result.dataset['result'] = word.toLowerCase();
  const assists = m.assistsTracked === true && typeof p.assists === 'number' ? p.assists : null;
  const kd = assists === null ? fig(`${p.kills} / ${p.deaths}`, 'K / D', 'sp-mrow-kd') : fig(`${p.kills} / ${p.deaths} / ${assists}`, 'K / D / A', 'sp-mrow-kd');
  const chev = hidden(element('span', 'sp-mrow-chev', '›'));
  a.append(thumb, words, result, kd, fig(int(p.score), 'Score', 'sp-mrow-score'), chev);
  const told = [`${map}, ${[m.mode ?? '', when].filter((x) => x !== '').join(', ')}:`, ...(word ? [`${word.toLowerCase()} ${p.roundsWon}–${p.roundsLost},`] : []),
    `${p.kills} kills ${p.deaths} deaths${assists === null ? '' : ` ${assists} assists`}, score ${int(p.score)}`];
  a.setAttribute('aria-label', told.join(' '));
  return a;
}

/** The career as one stat grid: a label over a number; W, L and W/L first where central serves them. */
function careerGrid(d: PlayerCareer): HTMLElement {
  const grid = element('dl', 'sp-stats');
  const tile = (k: string, label: string, value: string, chip?: string): void => {
    const box = element('div', 'sp-stat');
    box.dataset['k'] = k;
    const dt = element('dt', '', label);
    if (chip) dt.append(document.createTextNode(' '), element('span', 'sp-chip', chip));
    box.append(dt, element('dd', '', value));
    grid.append(box);
  };
  if (isNum(d.wins) && isNum(d.losses)) {
    tile('w', 'W', int(d.wins));
    tile('l', 'L', int(d.losses));
    tile('wl', 'W/L', isNum(d.wl) ? d.wl.toFixed(2) : '–');
    const played = d.wins + d.losses;
    if (played > 0) {
      const bar = hidden(element('div', 'sp-wlbar'));
      const won = element('i');
      won.style.width = `${Math.round((100 * d.wins) / played)}%`;
      bar.append(won);
      grid.append(bar);
    }
  }
  tile('kills', 'Kills', int(d.kills));
  tile('deaths', 'Deaths', int(d.deaths));
  tile('kd', 'K/D', kdText(d.kd));
  tile('hs', 'Headshot %', hsText(d.hsPct));
  tile('hit', 'Accuracy', accText(d.hitPct));
  tile('games', 'Games', int(d.games));
  tile('time', 'Time played', d.timePlayedText);
  tile('plants', 'Plants', int(d.plants));
  tile('defuses', 'Defuses', int(d.defuses));
  tile('rescues', 'Rescues', int(d.rescues));
  // our tally (RESPAWN_KILLS_ADAPTATION), not the game's record: the board's "Ours" chip says so
  tile('respawn', 'Kills (respawn)', int(d.respawnKills), 'Ours');
  return grid;
}

export interface PlayerPageDeps {
  fetch?: (url: string) => Promise<PageResponse>;
  now?: () => number;
  /** Circle's way back (tests); default `location.assign`. */
  open?: (href: string) => void;
}

/**
 * Draws the player page of `name` (null: the document opened by itself -- the missing state) into the document's
 * `#stats-page` (its own document's) or its body, reads the four routes and draws; `stop` drops any answer still to come
 * and unbinds the keys and pads.
 */
export function mountPlayerPage(doc: Document, win: Window, name: string | null, deps: PlayerPageDeps = {}): { stop(): void } {
  const get = deps.fetch ?? ((url: string) => win.fetch(url, { cache: 'no-cache', headers: { accept: 'application/json' } }));
  const open = deps.open ?? ((href: string): void => { win.location.assign(href); });
  const base = withSlash(siteBase());
  let stopped = false;
  let asked = 0;
  const { root, main } = statsFrame('player', 'Skip to the player');
  const hero = element('header', 'sp-top sp-hero');
  const body = element('div', 'sp-body');
  main.append(hero, body);
  doc.documentElement.removeAttribute('data-console');
  (doc.getElementById('stats-page') ?? doc.body).replaceChildren(root);
  const unbind = bindStatsNav(root, { back: () => open(`${base}leaderboard`) });

  /** A route's answer: its status and, on a 2xx with an object body, the body; a thrown fetch rejects. */
  const ask = async (url: string): Promise<{ status: number; body: unknown }> => {
    const r = await get(url);
    if (!r.ok) return { status: r.status, body: null };
    const answer = await r.json();
    return { status: r.status, body: typeof answer === 'object' && answer !== null ? answer : null };
  };
  const got = async <T>(p: Promise<{ status: number; body: unknown }>): Promise<T | null> => {
    try { const r = await p; return r.body as T | null; } catch { return null; }
  };

  /** The head: the way back, the identity (or a title) on its trim, and what stands at its right. */
  const head = (here: string, title: HTMLElement, ...right: HTMLElement[]): void => {
    hero.classList.toggle('is-still', false);
    const id = element('div', 'sp-hero-id');
    id.append(title, hidden(element('span', 'sp-trim')));
    const row = element('div', 'sp-hero-body');
    const r = element('div', 'sp-hero-r');
    r.append(...right);
    row.append(id, r);
    hero.replaceChildren(crumbs(here, base), row);
  };
  /** The head's identity before the career answers: the name as the title; LCM-20: a single identity, so no empty medal slot. */
  const plainHead = (who: string): void => head(who, playerIdent(doc, { name: who }, 'lg', { nameAs: 'h1', medalSlot: 'fit' }));

  /** A sheet's body whose content is still to come: marked loading. */
  const pending = (box: HTMLElement): HTMLElement => {
    box.setAttribute('data-loading', '');
    box.replaceChildren(loadLine());
    return box;
  };
  const settle = (box: HTMLElement, ...nodes: Node[]): void => {
    box.removeAttribute('data-loading');
    box.replaceChildren(...nodes);
  };

  const showMissing = (): void => {
    root.dataset['state'] = 'missing';
    head('Player not found', element('h1', '', 'No player by that name'));
    const back = element('a', 'sp-btn', 'See the leaderboard');
    back.href = `${base}leaderboard`;
    body.replaceChildren(back);
    doc.title = siteTitle('Player not found');
  };

  async function load(): Promise<void> {
    if (name === null) { showMissing(); return; }
    const who = name;
    const mine = ++asked;
    const live = (): boolean => !stopped && mine === asked;
    const enc = encodeURIComponent(who);
    root.dataset['state'] = 'loading';
    plainHead(who);
    body.replaceChildren(loadLine());
    doc.title = siteTitle(who);
    const career = ask(`${PLAYER_PAGE_API_ADAPTATION}${enc}`);
    const matches = ask(playerMatchesUrl(who, null));
    const weapons = ask(`${PLAYER_PAGE_API_ADAPTATION}${enc}/weapons`);
    const maps = ask(`${PLAYER_PAGE_API_ADAPTATION}${enc}/maps`);
    for (const p of [matches, weapons, maps]) p.catch(() => {});   // each awaited below; none left unhandled
    let c: { status: number; body: unknown };
    const showError = (): void => {
      root.dataset['state'] = 'error';
      body.replaceChildren(failPanel('Stats did not load', () => { void load(); }));
      doc.title = siteTitle('Player stats did not load');
    };
    try { c = await career; } catch { if (live()) showError(); return; }
    if (!live()) return;
    if (c.status === 404) { showMissing(); return; }
    if (c.body === null) { showError(); return; }
    const data = c.body as PlayerCareer;
    root.dataset['state'] = 'ready';
    doc.title = siteTitle(data.name);

    // the head: the way back, the identity (the name the page's h1), the ladder position and medal, the score
    const rank = element('div', 'sp-rank');
    if (data.ladder) rank.append(element('b', '', `No. ${int(data.ladder.position)}`), document.createTextNode(' '), element('small', '', `of ${int(data.ladder.total)}`));
    else { rank.classList.toggle('is-off', true); rank.append(element('b', '', 'Not on the ladder')); }
    const score = element('div', 'sp-hero-score');
    score.append(element('b', '', int(data.rating)), document.createTextNode(' '), element('small', '', 'Score'));
    head(data.name, playerIdent(doc, { name: data.name, tag: data.clanTag, medal: data.ladder?.medal ?? 0 }, 'lg', { nameAs: 'h1', medalSlot: 'fit' }), rank, score);

    // the body: the career, then the recent matches beside the weapons and the maps
    const recentBody = pending(element('div', 'sp-matches-body'));
    const gunsBody = pending(element('div', 'sp-sheet-body'));
    const playedBody = pending(element('div', 'sp-sheet-body'));
    const side = element('div', 'sp-side');
    side.append(sheetOf('Kills by weapon', 'sp-weapons', gunsBody), sheetOf('Maps played', 'sp-maps', playedBody));
    const cols = element('div', 'sp-cols');
    cols.append(sheetOf('Recent matches', 'sp-matches', recentBody), side);
    body.replaceChildren(sheetOf('Career', 'sp-career', careerGrid(data)), cols);

    const drawMaps = (a: MapsAnswer | null): void => {
      if (!live()) return;
      if (!a || !Array.isArray(a.maps)) { settle(playedBody, failLine(() => { pending(playedBody); void got<MapsAnswer>(ask(`${PLAYER_PAGE_API_ADAPTATION}${enc}/maps`)).then(drawMaps); })); return; }
      const rows = a.maps.filter((m) => m.matches > 0).sort((x, y) => y.matches - x.matches || (x.map < y.map ? -1 : 1));
      settle(playedBody, rows.length === 0 ? element('p', 'sp-none', 'No maps yet.')
        : bars(rows.slice(0, PLAYER_PAGE_BARS_MAX_ADAPTATION).map((m) => ({ label: m.mapName ?? m.map, n: m.matches, text: int(m.matches) }))));
      const still = stillOf(rows[0]?.map ?? null, rows[0]?.variant);   // DAY-STILLS-2: the most-played entry's variant
      if (still && !hero.querySelector('img.sp-hero-still')) {
        const img = element('img', 'sp-hero-still');
        img.src = still;
        img.alt = '';
        img.decoding = 'async';
        img.addEventListener('error', () => { img.remove(); hero.classList.toggle('is-still', false); }, { once: true });
        hero.prepend(img);
        hero.classList.toggle('is-still', true);
      }
    };
    void got<MapsAnswer>(maps).then(drawMaps);

    const drawWeapons = (a: WeaponsAnswer | null): void => {
      if (!live()) return;
      if (!a || !Array.isArray(a.weapons)) { settle(gunsBody, failLine(() => { pending(gunsBody); void got<WeaponsAnswer>(ask(`${PLAYER_PAGE_API_ADAPTATION}${enc}/weapons`)).then(drawWeapons); })); return; }
      const sums = new Map<string, number>();
      for (const w of a.weapons) sums.set(w.weapon || 'Unknown', (sums.get(w.weapon || 'Unknown') ?? 0) + w.kills);
      const rows = [...sums].filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).map(([label, n]) => ({ label, n, text: int(n) }));
      settle(gunsBody, rows.length === 0 ? element('p', 'sp-none', 'No kills yet.') : bars(rows.slice(0, PLAYER_PAGE_BARS_MAX_ADAPTATION)));
    };
    void got<WeaponsAnswer>(weapons).then(drawWeapons);

    const drawMatches = (a: MatchesAnswer | null): void => {
      if (!live()) return;
      if (!a || !Array.isArray(a.matches)) { settle(recentBody, failLine(() => { pending(recentBody); void got<MatchesAnswer>(ask(playerMatchesUrl(who, null))).then(drawMatches); })); return; }
      if (a.matches.length === 0) { settle(recentBody, element('p', 'sp-none', 'No matches yet.')); return; }
      const list = element('ol', 'sp-list');
      const row = (r: PlayerMatchRow): HTMLElement => { const li = element('li'); li.append(matchRowOf(r)); return li; };
      list.append(...a.matches.map(row));
      const status = element('p', 'sp-more-status s2u-visually-hidden');
      status.setAttribute('role', 'status');
      settle(recentBody, list, status);
      const more = (next: string | undefined): void => {
        if (next === undefined) return;
        const b = element('button', 'sp-btn sp-btn--ghost sp-more', 'Older matches');
        b.type = 'button';
        b.dataset['spItem'] = '';
        b.addEventListener('click', () => {
          b.disabled = true;
          void got<MatchesAnswer>(ask(playerMatchesUrl(who, next))).then((older) => {
            if (!live()) return;
            if (!older || !Array.isArray(older.matches)) {
              b.disabled = false;
              status.classList.toggle('s2u-visually-hidden', false);
              status.textContent = 'Did not load. Try again.';
              return;
            }
            const added = older.matches.map(row);
            list.append(...added);
            status.classList.toggle('s2u-visually-hidden', true);
            status.textContent = added.length === 0 ? 'No older matches' : `${added.length} more ${added.length === 1 ? 'match' : 'matches'}`;
            b.remove();
            more(older.next);
            // the keyboard's place: the first new row, else the next "Older matches", else the list's last row (never the body)
            (added[0]?.querySelector<HTMLElement>('a') ?? recentBody.querySelector<HTMLElement>('button.sp-more')
              ?? list.querySelector<HTMLElement>('li:last-child a'))?.focus();
          });
        });
        recentBody.append(b);
      };
      more(a.next);
    };
    void got<MatchesAnswer>(matches).then(drawMatches);
  }

  void load();
  return { stop: () => { stopped = true; unbind(); } };
}
