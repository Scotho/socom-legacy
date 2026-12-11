/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation): the podium -- LCM.R11's top 3 as cards, No. 1 drawn
 * in the centre, taller and gold (the stylesheet orders them; the DOM keeps rank order for a reader and the D-pad). Each
 * card stands on its most played map's still (DAY-STILLS: its variant), or on ink. The figures: the board's value, then
 * W, L, W/L (a dash until central serves them) and K/D.
 */
import type { BoardBy, BoardRow } from './api';
import { el, hidden, ident, stillBackground } from './dom';
import { boardHead, boardValue, wlOf } from './model';
import { kdText } from '../site/statFormat';

/** A row a card draws: the map it stands on, if any. */
export type CardRow = BoardRow & { topMap: string | null; topMapName: string | null };

export interface PodiumView { by: BoardBy; weapon: string | null; mark: number | null }

/** The W/L bar: the share won in good over the rest in bad; none until central serves wins and losses. */
export function wlBar(r: BoardRow): HTMLElement | null {
  const wl = wlOf(r);
  if (wl.pct === null) return null;
  const track = el('div', 'sp-wlbar');
  track.setAttribute('role', 'img');
  track.setAttribute('aria-label', `${wl.w} wins, ${wl.l} losses`);
  const fill = el('i');
  fill.style.width = `${Math.round(wl.pct * 10) / 10}%`;
  track.append(fill);
  return track;
}

/** The three cards; `first` is the item index of No. 1 (the D-pad's order). */
export function podium(cards: readonly CardRow[], v: PodiumView, first = 0): HTMLElement {
  const box = el('div', 'lb-podium');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Nos. 1 to 3');
  cards.forEach((r, i) => {
    const place = i + 1;
    const k = el('article', `lb-card lb-pod p${place}${place === 1 ? ' lb-card--first' : ''}`);
    k.dataset['place'] = String(place);
    k.dataset['item'] = String(first + i);
    k.tabIndex = -1;
    if (v.mark === r.pos) k.classList.add('lb-me');
    const bg = stillBackground(r.topMap, r.topMapVariant);
    if (bg !== null) {
      const img = hidden(el('div', 'lb-card-img'));
      img.style.backgroundImage = bg;
      k.append(img);
    }
    const top = el('div', 'lb-pod-top');
    top.append(hidden(el('span', 'lb-pod-place', String(r.pos))), el('span', 's2u-visually-hidden', `No. ${r.pos}`), ident(r, place === 1 ? 'lg' : 'md', 'fit'));
    const val = el('div', 'lb-pod-val sp-num', boardValue(v.by, r, v.weapon));
    val.append(' ', el('small', '', boardHead(v.by, v.weapon)));
    const wl = wlOf(r);
    const figs = el('div', 'lb-pod-wl sp-num');
    figs.append(el('span', 'sp-g', `${wl.w} W`), el('span', 'sp-b', `${wl.l} L`), el('span', '', `${wl.ratio} W/L`), el('span', 'lb-kd', `${kdText(r.kd)} K/D`));
    k.append(top, val, figs);
    const bar = wlBar(r);
    if (bar) k.append(bar);
    box.append(k);
  });
  return box;
}
