/**
 * LCM-4b (product track, OT.R53; an adaptation, no original screen): the players card -- the players online as two
 * columns of name cells (`[medal] [TAG] Name`, the kit's `nameCellSvg`), sorted by medal (highest first) then by name
 * without case, "+N more" past the rows that fit, 1200 x 675 on the card kit (`cards/kit.ts`: the palette, the wordmark,
 * the "<time> ET" label). The mockup: `docs/specs/assets/live-cards/players-card.html` (its look, in the kit's language;
 * no emblem, no "SOCOM II Legacy" text, no SNAPSHOT). Rendered by `renderLobbyPng`; served at `/api/live/players.png`
 * (`lobbyLinkHttp.ts`). The top row is shared with the ladder card (`ladderCard.ts`, LCM.R9's "the wordmark, a thin rule,
 * PLAYER RANKING, the time at the right").
 *
 * LCM-PL (the owner, 2026-11-11 ~04:20Z: "split it out so we show all players with as many posts as that requires"): the
 * card is paged -- page n draws the named players (n-1)*20 .. n*20-1 in the card's order with no "+N more"
 * (`PLAYERS_CARD_PAGE_SIZE_ADAPTATION`), at most `PLAYERS_CARD_PAGES_MAX_ADAPTATION` pages; the pages are the named
 * players', so no page is drawn with no names (but page 1 while nobody is named); the last page keeps "+N more" for the
 * players past the bound and the sessions not yet named. Each page is served at `/api/live/players/<n>.png` and the Discord players channel posts one message a
 * page (`deploy/discord-live/`).
 */
import type { CardAssets } from './assets';
import { CARD_COLOURS, escapeXml, etTime, logoSvg, nameCellSvg, type NameCell } from './kit';

/** An adaptation: the players card is 1200 x 675, as the lobby card (the plan's Global constraints). */
export const PLAYERS_PNG_SIZE = { width: 1200, height: 675 } as const;

/** An adaptation: the ladder mockup is drawn 960 wide and the cards are 1200, so each of its lengths is x 1.25. */
export const CARD_MOCKUP_SCALE_ADAPTATION = 1200 / 960;
const S = CARD_MOCKUP_SCALE_ADAPTATION;
/** An adaptation: the mockups' top row -- 20 px from the top, 30 px sides, the wordmark 150 px wide, the row 54 px tall. */
const CARD_TOP_ROW_ADAPTATION = { top: 20 * S, side: 30 * S, logoWidth: 150 * S, rowHeight: 54 * S } as const;
/** An adaptation: the top row's thin rule (`.vr`: 1 x 34 px, bone at .45, 20 px before and 22 px after it). */
const CARD_TOP_RULE_ADAPTATION = { height: 34 * S, before: 20 * S, after: 22 * S, opacity: 0.45 } as const;
/** An adaptation: the label after the rule (`.what`: 17 px at 500, tracked .12em) and the time (`.when`: 18 px at 500, tracked .04em). */
const CARD_TOP_LABEL_ADAPTATION = { size: 17 * S, tracking: 0.12, timeSize: 18 * S, timeTracking: 0.04 } as const;
/** An adaptation: Oswald's cap height in em, to centre a text on a row. */
const CARD_CAP_EM_ADAPTATION = 0.72;
/** An adaptation: Oswald's baseline below a line-height-1 box's top, in em (as the lobby card's). */
export const CARD_BASELINE_EM_ADAPTATION = 0.952;

/** An adaptation: the title (the ladder mockup's `.title`: 92 px top, 72 px at 700), here "<n> ONLINE", at the first column's left edge (LCM-14). */
const PLAYERS_TITLE_ADAPTATION = { top: 92 * S, size: 72 * S, weight: 700 } as const;
/** An adaptation: the columns (the mockup's `.cols`: two, 28 px apart, a row's top rule teal at .25), 34 px sides, from 196 px down, 32 px rows, 17.5 px names. */
const PLAYERS_COLUMNS_ADAPTATION = { side: 34 * S, gap: 28 * S, top: 196 * S, rowHeight: 32 * S, size: 17.5 * S, foot: 20 * S, ruleOpacity: 0.25 } as const;
/** An adaptation: "+N more" (the mockup's dim brass line), bone at .55 in the last place. */
const PLAYERS_MORE_OPACITY_ADAPTATION = 0.55;
/** An adaptation: the order, the medal (5 ADMIRAL first, none last) then the name without case, then the name as written. */
export const PLAYERS_ORDER_ADAPTATION = 'medal descending, then name case-insensitive, then name' as const;

function num(v: number): string {
  return String(Math.round(v * 100) / 100);
}

/** The baseline that centres an Oswald text of `size` on `centre`. */
export function cardCentredBaseline(centre: number, size: number): number {
  return centre + (size * CARD_CAP_EM_ADAPTATION) / 2;
}

/** The cards' top row: the wordmark, a thin rule, `label` in tracked capitals, and "<time> ET" at the right. */
export function cardTopRowSvg(label: string, at: Date, assets: CardAssets, w: number): string {
  const T = CARD_TOP_ROW_ADAPTATION;
  const R = CARD_TOP_RULE_ADAPTATION;
  const L = CARD_TOP_LABEL_ADAPTATION;
  const centre = T.top + T.rowHeight / 2;
  const ruleX = T.side + T.logoWidth + R.before;
  return logoSvg(assets, T.side, T.top, T.logoWidth)
    + `<rect x="${num(ruleX)}" y="${num(centre - R.height / 2)}" width="1" height="${num(R.height)}" fill="${CARD_COLOURS.bone}" fill-opacity="${R.opacity}"/>`
    + `<text x="${num(ruleX + 1 + R.after)}" y="${num(cardCentredBaseline(centre, L.size))}" font-family="Oswald" font-weight="500" font-size="${num(L.size)}" letter-spacing="${num(L.size * L.tracking)}" fill="${CARD_COLOURS.bone}">${escapeXml(label)}</text>`
    + `<text x="${num(w - T.side)}" y="${num(cardCentredBaseline(centre, L.timeSize))}" text-anchor="end" font-family="Oswald" font-weight="500" font-size="${num(L.timeSize)}" letter-spacing="${num(L.timeSize * L.timeTracking)}" fill="${CARD_COLOURS.bone}">${escapeXml(etTime(at))}</text>`;
}

/** The cells in the card's order (`PLAYERS_ORDER_ADAPTATION`). */
export function playersInOrder(cells: readonly NameCell[]): NameCell[] {
  const key = (c: NameCell): number => (Number.isInteger(c.medal) && c.medal >= 1 && c.medal <= 5 ? c.medal : 0);
  return [...cells].sort((a, b) => {
    const m = key(b) - key(a);
    if (m !== 0) return m;
    const al = a.name.toLowerCase();
    const bl = b.name.toLowerCase();
    if (al !== bl) return al < bl ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

/** The rows a column holds between the columns' top and the foot (10 at 1200 x 675). */
function playersRows(): number {
  const C = PLAYERS_COLUMNS_ADAPTATION;
  return Math.max(1, Math.floor((PLAYERS_PNG_SIZE.height - C.foot - C.top) / C.rowHeight));
}

/** LCM-PL (an adaptation): a page's places -- the card's two columns of the rows that fit (10), so 20 players a page. */
export const PLAYERS_CARD_PAGE_SIZE_ADAPTATION = playersRows() * 2;

/**
 * LCM-PL (an adaptation): at most 10 pages, 200 players by name; past it the last page keeps "+N more". Generous: well
 * past the crowds seen online so far, and a bound on the work -- a player joining moves every page after their place in
 * the order, so each such page is drawn again (within central's render budget, `cards/renderBudget.ts`) and warmed by the Worker (`CARD_WARMS_MAX_ADAPTATION`
 * a sweep); and ten messages a channel stay within one screen of Discord's history.
 */
export const PLAYERS_CARD_PAGES_MAX_ADAPTATION = 10;

/** The players the card counts: the full count, or the cells when more are named (a count read a moment apart). */
function totalOf(cells: readonly NameCell[], count: number): number {
  return Math.max(Math.max(0, Math.trunc(count)), cells.length);
}

/**
 * LCM-PL: the pages the card has (at least one, at most `PLAYERS_CARD_PAGES_MAX_ADAPTATION`) -- the named players'
 * (`cells`), not the count's (the review's F1): a session not yet named is counted in the last page's "+N more", never
 * given a page of its own, so no page is drawn with no names but page 1 while nobody is named. `_count` is kept for the
 * callers' symmetry with `playersCardPage`; it does not move the pages.
 */
export function playersCardPages(cells: readonly NameCell[], _count: number): number {
  return Math.min(PLAYERS_CARD_PAGES_MAX_ADAPTATION, Math.max(1, Math.ceil(cells.length / PLAYERS_CARD_PAGE_SIZE_ADAPTATION)));
}

/** LCM-PL review F4 (an adaptation): a page of one player is titled by its place, "#21" -- a bare "21" read as "21 online". */
export const PLAYERS_PAGE_ONE_PLACE_TITLE_ADAPTATION = '#<place>' as const;

/**
 * LCM-PL: what one page draws, and nothing else (its hash names its picture): its number, the top row's label, the title,
 * the cells by name and the players summed as "+N more" (0: none).
 */
export interface PlayersCardPage { page: number; label: string; title: string; cells: NameCell[]; more: number }

/**
 * LCM-PL: page `page` (1-based) of the players card, or null past the pages there are (`playersCardPages`: the named
 * players'). Page n draws the named players (n-1)*20 .. n*20-1 in the card's order (`PLAYERS_ORDER_ADAPTATION`) with no
 * "+N more"; the last page also counts every player not drawn by name (past the bound, or a session not yet named) as
 * "+N more", in its last place when the page is full. Page 1's title is the full count ("<n> ONLINE"); a later page's is
 * its places ("21–40"; the last page's run to the count, "21–45"; one place alone, "#21":
 * `PLAYERS_PAGE_ONE_PLACE_TITLE_ADAPTATION`), so it changes only with its own names -- and, on the last page, with the
 * players after them. With more than one page, the top row names the page ("PLAYERS ONLINE · PAGE n").
 */
export function playersCardPage(cells: readonly NameCell[], count: number, page: number): PlayersCardPage | null {
  const pages = playersCardPages(cells, count);
  if (!Number.isInteger(page) || page < 1 || page > pages) return null;
  const P = PLAYERS_CARD_PAGE_SIZE_ADAPTATION;
  const ordered = playersInOrder(cells);
  const total = totalOf(cells, count);
  const start = (page - 1) * P;
  const last = page === pages;
  let shown = ordered.slice(start, start + P);
  let more = last ? total - Math.min(ordered.length, start) - shown.length : 0;
  if (more > 0 && shown.length === P) { shown = shown.slice(0, P - 1); more++; }
  const end = last ? total : start + P;
  const title = page === 1 ? `${total} ONLINE` : end > start + 1 ? `${start + 1}–${end}` : `#${start + 1}`;
  const label = pages > 1 ? `PLAYERS ONLINE · PAGE ${page}` : 'PLAYERS ONLINE';
  return { page, label, title, cells: shown, more: Math.max(0, more) };
}

/**
 * The players card: `count` players online (the full count; `cells` may be fewer -- a session not yet named), page
 * `page` of them (`playersCardPage`; LCM-PL), their cells down the left column then the right. Every name escaped and cut
 * by the kit. A page past the pages there are is a RangeError.
 */
export function playersCardSvg(cells: readonly NameCell[], count: number, at: Date, assets: CardAssets, page = 1): string {
  const model = playersCardPage(cells, count, page);
  if (!model) throw new RangeError(`players card: no page ${page}`);
  return playersPageSvg(model, at, assets);
}

/** LCM-PL: one page of the players card (`playersCardPage`) as an SVG, 1200 x 675. */
export function playersPageSvg(model: PlayersCardPage, at: Date, assets: CardAssets): string {
  const { width: w, height: h } = PLAYERS_PNG_SIZE;
  const C = PLAYERS_COLUMNS_ADAPTATION;
  const T = PLAYERS_TITLE_ADAPTATION;
  const rows = playersRows();
  const colW = (w - 2 * C.side - C.gap) / 2;
  const parts: string[] = [
    `<rect width="${w}" height="${h}" fill="${CARD_COLOURS.ink}"/>`,
    cardTopRowSvg(model.label, at, assets, w),
    `<text x="${num(C.side)}" y="${num(T.top + T.size * CARD_BASELINE_EM_ADAPTATION)}" font-family="Oswald" font-weight="${T.weight}" font-size="${num(T.size)}" fill="${CARD_COLOURS.bone}">${escapeXml(model.title)}</text>`,
  ];
  const place = (i: number): { x: number; top: number; base: number } => {
    const col = Math.floor(i / rows);
    const top = C.top + (i % rows) * C.rowHeight;
    return { x: C.side + col * (colW + C.gap), top, base: cardCentredBaseline(top + C.rowHeight / 2, C.size) };
  };
  const rule = (x: number, top: number): string =>
    `<rect x="${num(x)}" y="${num(top)}" width="${num(colW)}" height="1" fill="${CARD_COLOURS.teal}" fill-opacity="${C.ruleOpacity}"/>`;
  model.cells.forEach((c, i) => {
    const p = place(i);
    parts.push(rule(p.x, p.top), nameCellSvg(c, p.x, p.base, { size: C.size, maxWidth: colW, assets }));
  });
  if (model.more > 0) {
    const p = place(model.cells.length);
    parts.push(rule(p.x, p.top), `<text x="${num(p.x)}" y="${num(p.base)}" font-family="Oswald" font-weight="400" font-size="${num(C.size)}" fill="${CARD_COLOURS.bone}" fill-opacity="${PLAYERS_MORE_OPACITY_ADAPTATION}">+${model.more} more</text>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`;
}
