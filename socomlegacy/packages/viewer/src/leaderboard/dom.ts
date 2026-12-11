/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation): the leaderboard's DOM helpers -- an element with
 * its class and its text (every string through `textContent`), the identity block, the medal and the map still. The
 * medal is behind this one module (`ident`) so the HD pack's icons (OT.R171, a later stage) change one place; today it
 * is `playerIdent`'s `/api/medals/<n>.png`, and a medal that fails to load vanishes (`../site/playerLink.ts`).
 * LATER 1798 stage 2c: the player and match pages build their parts here too (the frame, the way back, sheets, figures,
 * bars, the states), so the three pages are one look.
 */
import type { BoardRow } from './api';
import { playerIdent, type IdentSize } from '../site/playerLink';
import { stillUrl } from '../site/statFormat';
import { iconEl } from '../site/glyphs';

/** LCM-11b: central's public routes, at the site's origin (nginx proxies `/api/ladder/`, `/api/maps/`, `/api/medals/`). */
export const LEADERBOARD_API_ADAPTATION = '/api/';

/** An element of `tag` with `className` and, when given, its text. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A button of `type="button"` that calls `onClick`. */
export function button(className: string, onClick: () => void, text?: string): HTMLButtonElement {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** An element hidden from assistive tech (a drawn mark beside words that say it). */
export function hidden<T extends Element>(node: T): T {
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** The identity block (medal, clan tag, name as a link): a list row keeps its medal slot; a card or the detail fits it. */
export const ident = (r: Pick<BoardRow, 'name' | 'clan' | 'medal'>, size: IdentSize, medalSlot: 'fixed' | 'fit' = 'fixed'): HTMLElement =>
  playerIdent(document, { name: r.name, tag: r.clan, medal: r.medal }, size, { medalSlot });

/** A map stem the stills route serves ("MP72"): anything else draws on ink. */
export const isMapStem = (stem: string | null | undefined): stem is string => typeof stem === 'string' && /^MP[0-9]{1,2}$/.test(stem);

/** DAY-STILLS: a map's still for a background (`/api/maps/<STEM>[/<variant>]/still.png`), or null for ink. */
export function stillBackground(stem: string | null | undefined, variant?: string): string | null {
  return isMapStem(stem) ? `url("${stillUrl(LEADERBOARD_API_ADAPTATION, stem, variant)}")` : null;
}

/** An element drawn on a map's still, or on ink (`is-ink`) when there is none. */
export function onStill<T extends HTMLElement>(node: T, stem: string | null | undefined, variant?: string): T {
  const bg = stillBackground(stem, variant);
  if (bg === null) node.classList.add('is-ink');
  else node.style.backgroundImage = bg;
  return node;
}

// ---- LATER 1798 stage 2c: the subpages' parts (the player and match pages, in the board's look) ----------------------

/** The site's base (Vite's `BASE_URL`), one source for the stats pages' links. */
export const siteBase = (): string => import.meta.env.BASE_URL ?? '/';

/** The base with one trailing slash. */
export const withSlash = (base: string): string => (base.endsWith('/') ? base : `${base}/`);

/**
 * The subpages' way back, the board's eyebrow as a breadcrumb: Play (the launcher) and Leaderboard as the board's pills,
 * the page last (`aria-current="page"`).
 */
export function crumbs(here: string, base = siteBase()): HTMLElement {
  const b = withSlash(base);
  const nav = el('nav', 'sp-crumbs sp-eyebrow');
  nav.setAttribute('aria-label', 'Breadcrumb');
  const list = el('ol');
  const play = el('a', 'sp-home');
  play.href = b;
  play.append(iconEl(document, 'play', 'sp-ico'), el('span', '', 'Play'));
  const board = el('a', 'sp-home', 'Leaderboard');
  board.href = `${b}leaderboard`;
  const last = el('span', 'sp-crumb-here', here);
  last.setAttribute('aria-current', 'page');
  for (const node of [play, board, last]) { const li = el('li'); li.append(node); list.append(li); }
  nav.append(list);
  return nav;
}

/** A section's label on its rule (`h2.sp-sec`). */
export const secLabel = (text: string): HTMLElement => el('h2', 'sp-sec', text);

/** A sheet: a `section.sp-sheet` with its label and its content. */
export function sheetOf(label: string, className: string, ...content: Node[]): HTMLElement {
  const sec = el('section', `sp-sheet ${className}`.trim());
  sec.append(secLabel(label), ...content);
  return sec;
}

/** A figure: its number, its small label under it. */
export function fig(value: string, label: string, className = ''): HTMLElement {
  const box = el('span', `sp-fig ${className}`.trim());
  box.append(el('b', '', value), document.createTextNode(' '), el('small', '', label));
  return box;
}

/** Bars: a label, its count, a meter drawn and not read; `of` the whole a share is of, else the largest row. */
export function bars(rows: readonly { label: string; n: number; text?: string }[], of?: number): HTMLElement {
  const list = el('ul', 'sp-bars');
  const most = Math.max(1, of ?? Math.max(0, ...rows.map((r) => r.n)));
  for (const r of rows) {
    const li = el('li', 'sp-bar');
    const meter = hidden(el('span', 'sp-bar-m'));
    meter.style.setProperty('--sp-bar-w', `${Math.round((100 * r.n) / most)}%`);
    li.append(el('span', 'sp-bar-l', r.label), document.createTextNode(' '), el('span', 'sp-bar-v', r.text ?? String(r.n)), meter);
    list.append(li);
  }
  return list;
}

/** A loading line: a polite status, said once. */
export function loadLine(text = 'Loading…'): HTMLElement {
  const p = el('p', 'sp-load', text);
  p.setAttribute('role', 'status');
  return p;
}

/** A page's failure: the error panel, its one line as a heading, and Try again. */
export function failPanel(title: string, retry: () => void): HTMLElement {
  const box = el('div', 'sp-state sp-state--error');
  box.setAttribute('role', 'alert');
  box.append(hidden(el('span', 'sp-state-mark', '!')), el('h2', '', title), button('sp-btn', retry, 'Try again'));
  return box;
}

/** A sheet's own failure: "Did not load." and its Try again. */
export function failLine(retry: () => void): HTMLElement {
  const box = el('div', 'sp-fail');
  box.append(el('p', '', 'Did not load.'), button('sp-btn sp-btn--ghost', retry, 'Try again'));
  return box;
}

/** An empty panel: its title and, when given, one short line. */
export function emptyPanel(title: string, line = '', level: 'h2' | 'h3' = 'h3'): HTMLElement {
  const box = el('div', 'sp-state');
  box.append(hidden(el('span', 'sp-state-mark', '–')), el(level, '', title));
  if (line) box.append(el('p', '', line));
  return box;
}

/** The stats pages' frame: the `.sp` root, the skip link, the sky, the app column and the main landmark. */
export function statsFrame(page: 'player' | 'match', skipText: string): { root: HTMLElement; main: HTMLElement } {
  const root = el('div', 'sp');
  root.dataset['page'] = page;
  const skip = el('a', 's2u-skip', skipText);
  skip.href = '#sp-main';
  const app = el('div', 'sp-app');
  const main = el('main', 'sp-main');
  main.id = 'sp-main';
  main.tabIndex = -1;
  app.append(main);
  root.append(skip, hidden(el('div', 'sp-sky')), app);
  return { root, main };
}
