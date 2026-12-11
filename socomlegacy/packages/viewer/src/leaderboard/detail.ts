/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation): the detail card of the focused player -- shown
 * beside the sheet from 1200 px (the stylesheet; below it the focused row carries the detail). Its head the player's
 * most played map's still (or ink), then the medal, name and clan, the rank on this board and period with the board's
 * value, W / L / W/L (a dash until central serves them) and the bar, the stat grid, and the link to the record with the
 * Cross glyph (`../site/glyphs.ts`, the launcher's own).
 */
import type { BoardBy, BoardPeriod, BoardRow } from './api';
import { el, hidden, ident, onStill } from './dom';
import { boardHead, boardValue, DASH, periodLabel, railOf, timeText, wlOf } from './model';
import { wlBar } from './podium';
import { accText, hsText, int, kdText } from '../site/statFormat';
import { hasPlayerPage, playerHref } from '../site/playerLink';
import { padButtonEl } from '../site/glyphs';

export interface DetailView { by: BoardBy; period: BoardPeriod; weapon: string | null }

/** The card's contents for `r` (null: an empty card while nothing is shown). */
export function detail(r: (BoardRow & { topMap?: string | null; topMapName?: string | null }) | null, v: DetailView): HTMLElement[] {
  if (r === null) {
    const still = hidden(el('div', 'lb-d-still is-ink'));
    return [still, el('div', 'lb-d-empty', DASH)];
  }
  const still = onStill(el('div', 'lb-d-still'), r.topMap, r.topMapVariant);
  if (r.topMapName) {
    const l = el('span', 'lb-d-still-l', 'Most played');
    l.append(' ', el('b', '', r.topMapName));
    still.append(l);
  }
  const body = el('div', 'lb-d-body');
  const id = el('div', 'lb-d-id');
  id.append(ident(r, 'lg', 'fit'));
  const place = el('div', 'lb-d-place');
  const pos = el('span', 'lb-d-pos', `#${int(r.pos)}`);
  pos.append(' ', el('small', '', `${v.weapon !== null ? `${railOf(v.by).label} · ${v.weapon}` : railOf(v.by).label} · ${periodLabel(v.period)}`));
  const main = el('span', 'lb-d-main sp-num', boardValue(v.by, r, v.weapon));
  main.append(' ', el('small', '', boardHead(v.by, v.weapon)));
  place.append(pos, main);
  const wl = wlOf(r);
  const wlRow = el('div', 'lb-d-wl');
  for (const [k, value, cls] of [['Wins', wl.w, 'sp-g'], ['Losses', wl.l, 'sp-b'], ['W/L', wl.ratio, '']] as const) {
    const d = el('div');
    d.append(el('span', 'lb-d-k', k), el('span', `lb-d-v sp-num ${cls}`.trim(), value));
    wlRow.append(d);
  }
  const grid = el('dl', 'lb-d-grid');
  for (const [k, value] of [['Kills', int(r.kills)], ['Deaths', int(r.deaths)], ['K/D', kdText(r.kd)], ['HS %', hsText(r.hsPct)], ['Acc. %', accText(r.hitPct)],
    ['Objectives', int(r.objectives)], ['Games', int(r.games)], ['Time', timeText(r.timeSec)]] as const) {
    const d = el('div');
    d.append(el('dt', '', k), el('dd', 'sp-num', value));
    grid.append(d);
  }
  body.append(id, place, wlRow);
  const bar = wlBar(r);
  if (bar) body.append(bar);
  body.append(grid);
  if (hasPlayerPage(r.name)) {
    const open = el('a', 'lb-d-open');
    open.href = playerHref(r.name);
    open.append(el('span', '', 'Open record'), padButtonEl(document, 'cross', 'lb-pad'));
    body.append(open);
  }
  return [still, body];
}
