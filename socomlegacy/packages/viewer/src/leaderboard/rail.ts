/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation): the board rail uses the shared
 * straight selection row with a leading edge and check (LCM.R13: the five tab boards with each one's No. 1 from
 * `/leaders`, then the others under "More"; LATER 1798 stage 6: Wins and W/L among them, and the Clans tab under
 * "Clans"). Made once and updated in place, so a pressed row keeps the keyboard.
 */
import type { LeadersAnswer } from './api';
import { button, el } from './dom';
import { CLANS, MORE, RAIL, TABS, tabValue, type RailBoard, type RailBy } from './model';

export interface Rail { root: HTMLElement; buttons: HTMLButtonElement[]; paint: (by: RailBy, leaders: LeadersAnswer | null) => void }

/** The rail: `onPick` is called with a board when its row is pressed. */
export function rail(onPick: (by: RailBy) => void): Rail {
  const root = el('nav', 'lb-rail');
  root.setAttribute('aria-label', 'Boards');
  const row = (b: RailBoard, i: number): HTMLButtonElement => {
    const r = button(b.tab ? 'lb-rb' : 'lb-rb lb-rb--more', () => onPick(b.by));
    r.classList.add('s2u-choice');
    r.dataset['by'] = b.by;
    r.dataset['rail'] = String(i);
    r.append(el('span', 'lb-rb-n sp-num', String(i + 1).padStart(2, '0')), el('span', 'lb-rb-t', b.label));
    if (b.tab) r.append(el('span', 'lb-rb-d'));
    return r;
  };
  const tabs = el('div', 'lb-rail-list lb-rail-tabs');
  const more = el('div', 'lb-rail-list lb-rail-more');
  const clans = el('div', 'lb-rail-list lb-rail-clans');
  const buttons = RAIL.map(row);
  tabs.append(...buttons.slice(0, TABS.length));
  more.append(...buttons.slice(TABS.length, TABS.length + MORE.length));
  clans.append(...buttons.slice(TABS.length + MORE.length, TABS.length + MORE.length + CLANS.length));
  root.append(el('h2', 'sp-sec', 'Boards'), tabs, el('h2', 'sp-sec lb-sec--more', 'More'), more, el('h2', 'sp-sec lb-sec--more', 'Clans'), clans);

  const paint = (by: RailBy, leaders: LeadersAnswer | null): void => {
    buttons.forEach((b, i) => {
      const on = RAIL[i]!.by === by;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      const d = b.querySelector<HTMLElement>('.lb-rb-d');
      if (!d) return;
      const tab = RAIL[i]!.by as keyof LeadersAnswer['boards'];
      const first = leaders?.boards[tab] ?? null;
      d.textContent = first ? `${first.name} · ${tabValue(tab, first)}` : leaders ? '–' : '';
      if (first) d.title = first.name; else d.removeAttribute('title');
    });
  };
  return { root, buttons, paint };
}
