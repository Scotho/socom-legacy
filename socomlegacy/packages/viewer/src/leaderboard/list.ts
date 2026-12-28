/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation): the list from No. 4 (LCM.R11) -- each row its
 * position, identity (medal, name, clan tag), the board's value, W, L, W/L (LATER 1798 stage 6: as served, a dash for a
 * row without them), K/D and Games; the focused row expands (the stylesheet opens `.lb-more`) to its W/L bar, top map
 * still, top weapon, K/D, HS % and Games. A column head that is a board asks it (`COLUMN_BOARDS_ADAPTATION`; W the Wins
 * board, W/L the W/L board; L is none). The Clans tab's list (`clanList`): rank, tag, name, members, score, and (LATER
 * 1894) W, L and W/L, its Score, W and W/L heads its sorts. The pager
 * under either: the first page, the last, and `LEADERBOARD_PAGER_SPAN_ADAPTATION` either side of the current one.
 */
import type { BoardBy, BoardRow, ClanBy, ClanRow } from './api';
import { button, el, hidden, ident, onStill } from './dom';
import { boardHead, boardValue, DASH, pageStarts, partners, wlOf } from './model';
import { wlBar } from './podium';
import { hsText, int, kdText } from '../site/statFormat';

/** LCM-11b: the pager shows the first page, the last, and this many either side of the current one; the rest a gap. */
export const LEADERBOARD_PAGER_SPAN_ADAPTATION = 1;

export interface ListView { by: BoardBy; weapon: string | null; mark: number | null; label: string }

/** A labelled figure of the expanded row ("Top weapon", "–"). */
function kv(key: string, label: string, value: string): HTMLElement {
  const box = el('div', 'lb-kv');
  box.dataset['k'] = key;
  box.append(el('small', '', label), el('b', 'sp-num', value));
  return box;
}

/** The rows' table: its head, then one row per answer row; `first` is the item index of the first row. */
export function list(rows: readonly BoardRow[], v: ListView, onBoard: (by: BoardBy, col: string) => void, first = 0): HTMLElement {
  const p = partners(v.by);
  const box = el('div', 'lb-list lb-table');
  box.setAttribute('role', 'table');
  box.setAttribute('aria-label', v.label);
  const head = el('div', 'lb-lh');
  head.setAttribute('role', 'row');
  const ch = (c: string, label: string, right: boolean, by: BoardBy | null = null, sorted = false): HTMLElement => {
    const h = el('span', `lb-ch${right ? ' r' : ''}`);
    h.setAttribute('role', 'columnheader');
    h.dataset['c'] = c;
    if (sorted) h.setAttribute('aria-sort', 'descending');
    if (by !== null && !sorted) {
      const b = button('lb-sb', () => onBoard(by, c), label);
      b.title = `Show the ${label} board`;
      h.append(b);
    } else h.textContent = label;
    return h;
  };
  head.append(ch('pos', '#', true), ch('nm', 'Player', false), ch('mv', boardHead(v.by, v.weapon), true, null, true),
    ch('w', 'W', true, v.by === 'wins' ? null : 'wins'), ch('l', 'L', true), ch('wl', 'W/L', true, v.by === 'wl' ? null : 'wl'),
    ch('kd', p.kd.head, true, p.kd.by), ch('g', p.g.head, true, p.g.by));
  const body = el('div', 'lb-rows');
  body.setAttribute('role', 'rowgroup');
  rows.forEach((r, i) => {
    const wl = wlOf(r);
    const tr = el('div', 'lb-row');
    tr.setAttribute('role', 'row');
    tr.dataset['item'] = String(first + i);
    tr.tabIndex = -1;
    if (v.mark === r.pos) tr.classList.add('lb-me');
    const cell = (c: string, text: string, cls = ''): HTMLElement => {
      const td = el('span', `lb-cell${cls ? ` ${cls}` : ''}`, text);
      td.setAttribute('role', 'cell');
      td.dataset['c'] = c;
      return td;
    };
    const nm = el('span', 'lb-cell nm');
    nm.setAttribute('role', 'cell');
    nm.dataset['c'] = 'nm';
    nm.append(ident(r, 'sm'), el('span', 'lb-sub sp-num', `${wl.w} W · ${wl.l} L · ${int(r.games)} games`));
    tr.append(cell('pos', String(r.pos), 'r pos'), nm, cell('mv', boardValue(v.by, r, v.weapon), 'r mv'), cell('w', wl.w, 'r w'), cell('l', wl.l, 'r l'),
      cell('wl', wl.ratio, 'r wl'), cell('kd', p.kd.fmt(r), 'r'), cell('g', p.g.fmt(r), 'r'));
    // the focused row's figures (the stylesheet opens them)
    const more = el('div', 'lb-more');
    more.setAttribute('role', 'cell');
    const inner = el('div', 'lb-more-in');
    const wlBox = kv('wl', 'W/L', wl.ratio);
    wlBox.classList.add('lb-wlb');
    const bar = wlBar(r);
    if (bar) wlBox.append(bar);
    const map = kv('top-map', 'Top map', r.topMapName ?? DASH);
    map.classList.add('map');
    const still = onStill(hidden(el('span', 'sp-still')), r.topMap, r.topMapVariant);
    map.prepend(still);
    inner.append(wlBox, map, kv('top-weapon', 'Top weapon', r.topWeapon ?? DASH), kv('kd', 'K/D', kdText(r.kd)), kv('hs', 'HS %', hsText(r.hsPct)), kv('games', 'Games', int(r.games)));
    const clip = el('div');
    clip.append(inner);
    more.append(clip);
    tr.append(more);
    body.append(tr);
  });
  box.append(head, body);
  return box;
}

/**
 * LATER 1798 stage 6: the Clans tab's table in the list's look -- the head, then one row per clan: its rank, tag, name,
 * members, score (the clans' board's value) and (LATER 1894) W, L and W/L as central serves them (a dash for a row
 * without them, an older central's). The head's Score, W and W/L ask their sort (`onSort`, as the players' list's heads
 * ask a board), the sorted one marked descending; L sorts nothing. No expanding figures; `first` the first row's item index.
 */
export function clanList(rows: readonly ClanRow[], label: string, sort: ClanBy, onSort: (by: ClanBy, col: string) => void, first = 0): HTMLElement {
  const box = el('div', 'lb-list lb-table lb-clans');
  box.setAttribute('role', 'table');
  box.setAttribute('aria-label', label);
  const head = el('div', 'lb-lh');
  head.setAttribute('role', 'row');
  const cols: readonly [string, string, boolean, ClanBy | null][] = [
    ['pos', '#', true, null], ['tag', 'Tag', false, null], ['nm', 'Clan', false, null], ['mb', 'Members', true, null], ['mv', 'Score', true, 'score'],
    ['w', 'W', true, 'wins'], ['l', 'L', true, null], ['wl', 'W/L', true, 'wl'],
  ];
  for (const [c, text, right, by] of cols) {
    const h = el('span', `lb-ch${right ? ' r' : ''}`);
    h.setAttribute('role', 'columnheader');
    h.dataset['c'] = c;
    if (by !== null && by === sort) {
      h.setAttribute('aria-sort', 'descending');
      h.tabIndex = -1;   // the keyboard lands on it after its button asked it (the page's refocus)
    }
    if (by !== null && by !== sort) {
      const b = button('lb-sb', () => onSort(by, c), text);
      b.title = `Sort the clans by ${text}`;
      h.append(b);
    } else h.textContent = text;
    head.append(h);
  }
  const body = el('div', 'lb-rows');
  body.setAttribute('role', 'rowgroup');
  rows.forEach((r, i) => {
    const wl = wlOf(r);
    const tr = el('div', 'lb-row');
    tr.setAttribute('role', 'row');
    tr.dataset['item'] = String(first + i);
    tr.tabIndex = -1;
    for (const [c, text, cls] of [['pos', String(r.pos), 'r pos'], ['tag', r.tag ?? DASH, 'tag'], ['nm', r.name, 'nm'], ['mb', int(r.members), 'r'], ['mv', int(r.score), 'r mv'],
      ['w', wl.w, 'r w'], ['l', wl.l, 'r l'], ['wl', wl.ratio, 'r wl']] as const) {
      const td = el('span', `lb-cell ${cls}`, text);
      td.setAttribute('role', 'cell');
      td.dataset['c'] = c;
      tr.append(td);
    }
    body.append(tr);
  });
  box.append(head, body);
  return box;
}

/** The pager: the rows shown (`from` to `last` of `total`), and `onPage(from, label)` with a page's first position. */
export function pager(total: number, from: number, last: number, onPage: (from: number, label: string) => void, starts: number[] = pageStarts(total)): HTMLElement {
  const box = el('div', 'lb-pager');
  const at = Math.max(0, starts.indexOf(from));
  box.append(el('span', 'lb-count sp-num', `${from}–${last} of ${int(total)}`));
  const btns = el('div', 'lb-pg-btns');
  btns.setAttribute('role', 'group');
  btns.setAttribute('aria-label', 'Pages');
  const step = (label: string, glyph: string, i: number, disabled: boolean): HTMLButtonElement => {
    const b = button('lb-pg', () => onPage(starts[i]!, label));
    b.setAttribute('aria-label', label);
    b.append(hidden(el('span', '', glyph)));
    b.disabled = disabled;
    return b;
  };
  btns.append(step('Previous page', '‹', at - 1, at === 0));
  let gap = false;
  starts.forEach((f, i) => {
    if (!(i === 0 || i === starts.length - 1 || Math.abs(i - at) <= LEADERBOARD_PAGER_SPAN_ADAPTATION)) {
      if (!gap) btns.append(hidden(el('span', 'lb-gap', '…')));
      gap = true;
      return;
    }
    gap = false;
    const label = `Page ${i + 1}`;
    const b = button('lb-pg', () => onPage(f, label), String(i + 1));
    b.setAttribute('aria-label', label);
    if (i === at) b.setAttribute('aria-current', 'page');
    btns.append(b);
  });
  btns.append(step('Next page', '›', at + 1, at >= starts.length - 1));
  box.append(btns);
  return box;
}
