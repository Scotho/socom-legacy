import { btn, esc, shoulder, type FaceButton } from '../icons';

/**
 * LUI-0 (docs/plans/2026-12-09-launcher-submenus.md, "The design": the Browse template; LUI.R3, the house look): the
 * launcher parts a Browse screen is built of -- Replays (LUI-7), the briefing room (LUI-9), the service record (LUI-14)
 * and the screens after them. A list on the left (rows of 84 design px, 96 with a map still of 150x84, the name and one
 * line under it, the figures at the right in mono), a detail card on the right (about 640 of 1920: the still as its hero
 * under a shade, the facts, the actions each with its button), the tabs L1 / R1 step, the one gold focus every list
 * wears, and the one empty / loading / error block. The look is `../console.css`, the LUI-0 block at its end.
 *
 * What a screen shows is its own (CX.R5: what the server and the disc report, nothing invented): these parts take words
 * and escape every one, but a card's `html`, which is the screen's own markup, already escaped. The click reaches the
 * grammar as every control's does: `data-act` (the screen's act) and `data-i` (the row's index); `data-fk` is the row's
 * focus key for the frame. Nothing here reads state or handles a press. A browser adaptation: the launcher look, nothing
 * of the game.
 *
 * The class names, for the screens and their sheets:
 * - `cx-browse` the template; `cx-browse__main` the list column; `cx-browse__list` the rows' scroll box;
 *   `cx-browse__foot` the line under it; `cx-browse__card` the card.
 * - `cx-browse__row` a row (`has-still`, `is-focused`, `is-marked`, `is-muted`); `cx-browse__still` its picture
 *   (`is-guide` without one); `cx-browse__text` its name and line; `cx-browse__figs` / `cx-browse__fig` its figures
 *   (`is-good`, `is-bad`, `is-gold`).
 * - `cx-browse__hero` (`has-still`), `cx-browse__shade`, `cx-browse__herotext`, `cx-browse__guide`, `cx-browse__body`,
 *   `cx-browse__facts`, `cx-browse__note`, `cx-browse__actions`, `cx-browse__action` (`is-primary`, `is-muted`): the card.
 * - `cx-browse__tabs`, `cx-browse__tab` (`is-current`), `cx-browse__hint`: the tabs.
 * - `cx-focus-gold` with `is-focused`: the one gold focus (a 4 px gold bar, a lit fill, a 1.5 px gold edge), for any
 *   list's row, not only these.
 * - The type roles, for any launcher text: `cx-tv-name` (22 px, the bright ink), `cx-tv-sub` (17 px, the ink dimmed),
 *   `cx-tv-fig` (22 px mono figures), `cx-tv-cap` (12 px mono capitals, the section blue), `cx-tv-hero` (34 px).
 * - `cx-state` (`cx-state--empty`, `--loading`, `--error`), `cx-state__title`, `cx-state__line`, `cx-state__hint`: the
 *   block. `cx-ours`: the Ours mark.
 */

/** A figure tone: good (a win), bad (a loss), gold (the player's own). Words carry the meaning too: never colour alone. */
export type BrowseTone = 'good' | 'bad' | 'gold';

/**
 * A map still: `src` the picture (the same-origin still a screen already draws, `./replays` `stillOf`), null where there
 * is none, and then `alt` is drawn as words in its place. `key` is set on the picture as `data-map-still`, so
 * `./replays` `attachMapStillFallback` hears a picture that fails and the screen draws it again as words.
 */
export interface BrowseStill { src: string | null; alt: string; key?: string }

/** A row figure: its value (in mono), an optional label above it, a tone, and `ours` for a figure the original never showed (LCM.R12). */
export interface BrowseFigure { value: string; label?: string; tone?: BrowseTone; ours?: boolean }

/**
 * One row of the list. `id` makes the focus key (`<key>-<id>`); `title` the name; `sub` one line under it; `still` when
 * the row names a map; `figures` at the right. `label` replaces the words a reader hears (by default the name, the line
 * and the figures). `marked` draws the screen mark of a chosen row (a launch target, your own line); `muted` a row whose
 * Cross does nothing (`aria-disabled`).
 */
export interface BrowseRow {
  id: string;
  title: string;
  sub?: string;
  /** LUI-7: a second line under the first (the Replays row: its length and date), drawn and said after it. */
  sub2?: string;
  still?: BrowseStill;
  figures?: readonly BrowseFigure[];
  label?: string;
  marked?: boolean;
  muted?: boolean;
  /** LUI-9: the row's click index (`data-i`) when it is not its place in the list (a tab showing part of a longer list). */
  at?: number;
}

/** A card fact: its label (mono capitals) and value (the body text), `ours` as a figure has it. */
export interface BrowseFact { label: string; value: string; ours?: boolean }

/**
 * A card action: the pad button that does it and its words. With `act` it is a button for the pointer (out of the tab
 * order, as the pad reaches it by its button; `data-i` is `i` when given); without, a plain line. `muted` an action
 * that cannot run now. The first action is the primary one.
 */
export interface BrowseAction { button: FaceButton; label: string; act?: string; i?: number; muted?: boolean }

/**
 * The detail card. `label` names it for a reader; `title` its heading over the hero, `kicker` a line above that;
 * `still` the hero picture (no still: no picture slot; a still with no picture: its words); `facts`; `html` the
 * screen own part (a rounds strip, the sides), ALREADY ESCAPED; `note` one line of plain words; `actions`.
 */
export interface BrowseCard {
  label: string;
  title: string;
  kicker?: string;
  still?: BrowseStill;
  facts?: readonly BrowseFact[];
  html?: string;
  note?: string;
  actions?: readonly BrowseAction[];
}

/** The block kinds: nothing to show, being read, could not be read. */
export type BrowseStateKind = 'empty' | 'loading' | 'error';

/**
 * The one empty / loading / error block: its title, one line under it, the button that answers it (`hint`, as "Square
 * Try again"). With `act` (and `fk`, its focus key) the block is a button for the pointer, out of the tab order.
 */
export interface BrowseState {
  kind: BrowseStateKind;
  title: string;
  line?: string;
  hint?: { button: FaceButton; label: string };
  act?: string;
  fk?: string;
}

/** The tabs L1 / R1 step: their names, the current one, the click act (`data-i` the tab index) and the group name. */
export interface BrowseTabs { items: readonly string[]; current: number; act: string; label: string }

/**
 * The template. `key` names the list (`data-key="browse-<key>"`, the frame keeps the focused row in view inside it) and
 * the rows focus keys; `act` is the rows click; `focus` the focused row (-1: none); `label` names the list for a reader.
 * `tabs` above the list; `state` the block (in the list place when there are no rows, after them when there are);
 * `foot` a line under the list; `card` the card at the right.
 */
export interface BrowseOpts {
  key: string;
  act: string;
  focus: number;
  label: string;
  tabs?: BrowseTabs;
  state?: BrowseState;
  foot?: string;
  card?: BrowseCard | null;
  /**
   * LUI-7: the screen own end part of the list, ALREADY ESCAPED (the Replays list More line, its status row): drawn
   * inside the list after the rows and the block. Given with no rows, it stands alone: no default empty block.
   */
  after?: string;
}

/** The Ours mark: one small word (LCM.R12, as the leaderboard and the player page chip a figure of ours). */
export const OURS_WORD = 'Ours';
/** The mark reason, for a pointer that rests on it. */
export const OURS_TITLE = 'Counted by this server: the original game did not show this figure';
/** The words of the empty block when a screen gives none. */
export const BROWSE_EMPTY_WORDS = 'Nothing to show yet';

/** The Ours mark beside a figure or a fact. */
export function oursHtml(): string {
  return `<span class="cx-ours" title="${esc(OURS_TITLE)}">${OURS_WORD}</span>`;
}

/**
 * A still in the slot class `cls`: the picture (lazy, its `data-map-still` key) or, with none, its words (`is-guide`).
 * `alt` is the picture alternative; a row passes `decorative` (its button label already names the map).
 */
export function stillHtml(s: BrowseStill, cls: string, decorative = false): string {
  if (s.src === null) return `<span class="${cls} is-guide" aria-hidden="true"><span>${esc(s.alt)}</span></span>`;
  const key = s.key !== undefined ? ` data-map-still="${esc(s.key)}"` : '';
  return `<span class="${cls}"${decorative ? ' aria-hidden="true"' : ''}><img src="${esc(s.src)}" alt="${decorative ? '' : esc(s.alt)}" loading="lazy" decoding="async"${key}></span>`;
}

function figureHtml(f: BrowseFigure): string {
  const cap = f.label !== undefined ? `<span class="cx-tv-cap">${esc(f.label)}</span>` : '';
  return `<span class="cx-browse__fig${f.tone ? ` is-${f.tone}` : ''}">${cap}<span class="cx-tv-fig">${esc(f.value)}</span>${f.ours ? oursHtml() : ''}</span>`;
}

/** What a reader hears for a row: its name, its line, each figure (its label first; an Ours figure said so). */
function rowWords(r: BrowseRow): string {
  if (r.label !== undefined) return r.label;
  const figs = (r.figures ?? []).map((f) => `${f.label !== undefined ? `${f.label} ` : ''}${f.value}${f.ours ? ` (${OURS_WORD})` : ''}`);
  return [r.title, r.sub ?? '', r.sub2 ?? '', ...figs].filter((x) => x !== '').join(', ');
}

/** One row: `i` its index (the click `data-i`), focused or not, the screen act and the list key (its focus key `<key>-<id>`). */
export function browseRowHtml(r: BrowseRow, i: number, o: { focused: boolean; act: string; key: string }): string {
  const cls = `cx-browse__row cx-focus-gold${r.still ? ' has-still' : ''}${o.focused ? ' is-focused' : ''}${r.marked ? ' is-marked' : ''}${r.muted ? ' is-muted' : ''}`;
  const line = (t: string | undefined): string => (t !== undefined && t !== '' ? `<span class="cx-tv-sub">${esc(t)}</span>` : '');
  const text = `<span class="cx-browse__text"><span class="cx-tv-name">${esc(r.title)}</span>${line(r.sub)}${line(r.sub2)}</span>`;
  const figs = r.figures && r.figures.length ? `<span class="cx-browse__figs">${r.figures.map(figureHtml).join('')}</span>` : '';
  return `<button type="button" class="${cls}" data-act="${esc(o.act)}" data-i="${i}" data-fk="${esc(`${o.key}-${r.id}`)}" aria-label="${esc(rowWords(r))}"${r.muted ? ' aria-disabled="true"' : ''}>`
    + `${r.still ? stillHtml(r.still, 'cx-browse__still', true) : ''}${text}${figs}</button>`;
}

function actionHtml(a: BrowseAction, n: number): string {
  const cls = `cx-browse__action${n === 0 ? ' is-primary' : ''}${a.muted ? ' is-muted' : ''}`;
  const inner = `${btn(a.button)}${esc(a.label)}`;
  if (a.act === undefined) return `<span class="${cls}"${a.muted ? ' aria-disabled="true"' : ''}>${inner}</span>`;
  return `<button type="button" tabindex="-1" class="${cls}" data-act="${esc(a.act)}"${a.i !== undefined ? ` data-i="${a.i}"` : ''}${a.muted ? ' aria-disabled="true"' : ''}>${inner}</button>`;
}

/** The detail card: the hero (the still under a shade, the kicker and the title), then the facts, the screen part, the note, the actions. */
export function browseCardHtml(c: BrowseCard): string {
  const pic = c.still ? (c.still.src === null
    ? `<span class="cx-browse__guide" aria-hidden="true">${esc(c.still.alt)}</span>`
    : `<img src="${esc(c.still.src)}" alt="${esc(c.still.alt)}" loading="lazy" decoding="async"${c.still.key !== undefined ? ` data-map-still="${esc(c.still.key)}"` : ''}>`) : '';
  const has = c.still !== undefined && c.still.src !== null;
  const hero = `<div class="cx-browse__hero${has ? ' has-still' : ''}">${pic}<span class="cx-browse__shade" aria-hidden="true"></span>`
    + `<div class="cx-browse__herotext">${c.kicker !== undefined ? `<span class="cx-tv-cap">${esc(c.kicker)}</span>` : ''}<h2 class="cx-tv-hero">${esc(c.title)}</h2></div></div>`;
  const facts = c.facts && c.facts.length
    ? `<dl class="cx-browse__facts">${c.facts.map((f) => `<dt class="cx-tv-cap">${esc(f.label)}</dt><dd class="cx-tv-name">${esc(f.value)}${f.ours ? oursHtml() : ''}</dd>`).join('')}</dl>` : '';
  const note = c.note !== undefined && c.note !== '' ? `<p class="cx-browse__note">${esc(c.note)}</p>` : '';
  const actions = c.actions && c.actions.length ? `<div class="cx-browse__actions">${c.actions.map(actionHtml).join('')}</div>` : '';
  return `<aside class="cx-browse__card" aria-label="${esc(c.label)}">${hero}<div class="cx-browse__body">${facts}${c.html ?? ''}${note}${actions}</div></aside>`;
}

/** The tabs L1 / R1 step: the L1 hint, a button per tab (the current one `is-current`, `aria-current`), the R1 hint. */
export function browseTabsHtml(t: BrowseTabs): string {
  const tabs = t.items.map((name, i) => `<button type="button" class="cx-browse__tab${i === t.current ? ' is-current' : ''}" data-act="${esc(t.act)}" data-i="${i}"${i === t.current ? ' aria-current="true"' : ''}>${esc(name)}</button>`).join('');
  return `<nav class="cx-browse__tabs" aria-label="${esc(t.label)}"><span class="cx-browse__hint" aria-hidden="true">${shoulder('L1')}</span>${tabs}<span class="cx-browse__hint" aria-hidden="true">${shoulder('R1')}</span></nav>`;
}

/** The one empty / loading / error block (a status; loading busy). Not a row: it carries no `data-i`. */
export function stateBlockHtml(s: BrowseState): string {
  const inner = `<span class="cx-state__title cx-tv-name">${esc(s.title)}</span>`
    + `${s.line !== undefined && s.line !== '' ? `<span class="cx-state__line cx-tv-sub">${esc(s.line)}</span>` : ''}`
    + `${s.hint ? `<span class="cx-state__hint">${btn(s.hint.button)}${esc(s.hint.label)}</span>` : ''}`;
  const attrs = `class="cx-state cx-state--${s.kind}" data-state="${s.kind}"${s.kind === 'loading' ? ' aria-busy="true"' : ''}`;
  // A button keeps its own role (a status role would hide that it can be pressed).
  if (s.act === undefined) return `<div ${attrs} role="status">${inner}</div>`;
  return `<button type="button" tabindex="-1" ${attrs} data-act="${esc(s.act)}"${s.fk !== undefined ? ` data-fk="${esc(s.fk)}"` : ''}>${inner}</button>`;
}

/**
 * The Browse template: the list column (the tabs, the rows in their scroll box with the block, the foot) and the card.
 * A screen draws it inside its `.cx-screen__body`, under its `./head` `screenHead`.
 */
export function browseHtml(rows: readonly BrowseRow[], o: BrowseOpts): string {
  const state = o.state ?? (rows.length === 0 && !o.after ? { kind: 'empty' as const, title: BROWSE_EMPTY_WORDS } : undefined);
  const list = `<div class="cx-browse__list" data-scroll data-key="browse-${esc(o.key)}" role="group" aria-label="${esc(o.label)}">`
    + `${rows.map((r, i) => browseRowHtml(r, r.at ?? i, { focused: i === o.focus, act: o.act, key: o.key })).join('')}${state ? stateBlockHtml(state) : ''}${o.after ?? ''}</div>`;
  const main = `<div class="cx-browse__main">${o.tabs ? browseTabsHtml(o.tabs) : ''}${list}${o.foot !== undefined && o.foot !== '' ? `<div class="cx-browse__foot">${esc(o.foot)}</div>` : ''}</div>`;
  return `<div class="cx-browse">${main}${o.card ? browseCardHtml(o.card) : ''}</div>`;
}

/**
 * LUI-9 (a browser adaptation, as `./replays`' REPLAY-STILLS): a map's still asked by its STEM -- LCM.R6's owner stills at
 * central's public, same-origin route `/api/maps/<STEM>/still.png` (`/api/maps/<STEM>/<variant>/still.png` for a variant,
 * DAY-STILLS), the picture the replays list, the match page and the leaderboard already draw -- for a stem that route
 * answers (`MP<n>`) whose picture has not failed in this page; else no picture, and `alt` is drawn as words. A failed
 * picture is heard here as `./replays` `attachMapStillFallback` hears it (an image's `error`, which does not bubble, in the
 * capture phase at the document, by its `data-map-still` key); this listener is set when the module loads, so it hears a
 * failure before that one asks the page to draw again. No retry, no flicker.
 */
const BROWSE_STILL_STEM = /^MP\d{1,2}$/;
const browseFailedStills = new Set<string>();
if (typeof document !== 'undefined') {
  document.addEventListener('error', (e: Event): void => {
    const t = e.target;
    if (!(t instanceof Element) || t.tagName !== 'IMG') return;
    const key = t.getAttribute('data-map-still');
    if (key !== null) browseFailedStills.add(key);
  }, true);
}

/** The still for a map `stem` (and its `variant`), `alt` its name in words (MN-1: never the stem). */
export function browseMapStill(stem: string | null, variant: string | undefined, alt: string): BrowseStill {
  if (stem === null || !BROWSE_STILL_STEM.test(stem)) return { src: null, alt };
  const key = variant ? `${stem}/${variant}` : stem;
  return browseFailedStills.has(key) ? { src: null, alt } : { src: `/api/maps/${key}/still.png`, alt, key };
}
