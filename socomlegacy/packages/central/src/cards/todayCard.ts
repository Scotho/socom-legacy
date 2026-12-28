/**
 * LCM-7 (moved here from LCM-4b by the LCM controller; the design's Part 5; product track, an adaptation -- the original
 * has no "today" board, research 155 §3): the 🏅 today channel's card on the card kit -- the UTC day's top ten by kills
 * (`GET /api/stats/today`'s `top`, MS-2's `DayFold`), each a name cell with its medal and clan tag, its kills and its
 * matches; the day's totals; the time it was drawn. 1200 x 675, rendered by `renderLobbyPng`. The lobby-cap fold: on the
 * TOP 10 card's background (`TODAY_CARD_BACKDROP_ADAPTATION`, the brand key art and its treatment).
 */
import type { CardAssets } from './assets';
import { CARD_COLOURS, CARD_DISPLAY_FAMILY_ADAPTATION, escapeXml, nameCellSvg } from './kit';
import { cardTopRowSvg } from './playersCard';
import { ladderHero, topTenBackdropSvg } from '../ladderCard';

/** An adaptation: the today card's size, the lobby card's 16:9 (LCM.R5). */
export const TODAY_CARD_SIZE_ADAPTATION = { width: 1200, height: 675 } as const;

/**
 * An adaptation (the lobby-cap fold; the owner, 2026-11-11 ~02:10Z: "for the top 10 by kills, use the same background as
 * our top 10"): the card's background is the ladder card's TOP 10 one (`ladderCard.ts` `topTenBackdropSvg`: the brand key
 * art, `shared/brand/socom-legacy-hero-clean.jpg`, in its band and tone), not plain ink; without the file, the ink.
 */
export const TODAY_CARD_BACKDROP_ADAPTATION = topTenBackdropSvg;

/** An adaptation: the rows the card draws, the today route's top ten (`statsApiHttp.ts` `TODAY_TOP`). */
export const TODAY_CARD_ROWS_ADAPTATION = 10;

/** An adaptation: the card's measures, after the ladder card's top-ten table (`docs/specs/assets/live-cards/ladder-card.html`); the top row is the cards' shared one (`cardTopRowSvg`, LCM-14). */
const TODAY_CARD_LAYOUT_ADAPTATION = {
  side: 48,
  title: { baseline: 160, size: 64 }, sub: { baseline: 196, size: 17, tracking: 3 },
  table: { head: 238, top: 252, row: 40, size: 20, headSize: 14, headTracking: 2, pos: 48, name: 110, nameWidth: 640, kills: 980, matches: 1152 },
  shade: 0.04, muted: '#786e3b',
} as const;

export interface TodayRow { name: string; kills: number; matches: number; medal: number; tag: string }
export interface TodayCardView {
  /** The UTC day (`YYYY-MM-DD`). */
  day: string;
  /** When the state was drawn (the "<time> ET" label). */
  at: number;
  total: { matches: number; players: number };
  top: TodayRow[];
  /**
   * V21-W (`TODAY_CARD_FINAL_ADAPTATION`): a closed day's card -- the top row's label FINAL, `at` the day's close, an
   * empty day "No counted matches". Absent or false: today's card, as before.
   */
  final?: boolean;
}

/**
 * An adaptation (V21-W; the owner: past days "roll over and become static fixtures per
 * day"): a closed UTC day's card (`/api/stats/today.png?day=`, `statsApiHttp.ts` `TODAY_DAY_ROUTE_ADAPTATION`) reads
 * FINAL where today's reads TODAY, draws the day's close (its UTC midnight end) as its time, and says "No counted
 * matches" for a day with none (today's says "No matches yet today"). Today's card is unchanged.
 */
export const TODAY_CARD_FINAL_ADAPTATION = { label: 'FINAL', empty: 'No counted matches' } as const;

function n(v: number): string {
  return String(Math.round(v * 100) / 100);
}

function text(x: number, y: number, s: string, o: { size: number; fill: string; weight?: number; anchor?: 'end' | 'middle'; tracking?: number; family?: string; italic?: boolean }): string {
  return `<text x="${n(x)}" y="${n(y)}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''} font-family="${o.family ?? 'Oswald'}"${o.italic ? ' font-style="italic"' : ''}`
    + ` font-weight="${o.weight ?? 400}" font-size="${n(o.size)}"${o.tracking ? ` letter-spacing="${n(o.tracking)}"` : ''} fill="${o.fill}">${escapeXml(s)}</text>`;
}

/** The today card; `hero` the TOP 10 card's key art (`ladderHero()`, null: plain ink). */
export function todayCardSvg(today: TodayCardView, assets: CardAssets, hero: string | null = ladderHero()): string {
  const { width: W, height: H } = TODAY_CARD_SIZE_ADAPTATION;
  const L = TODAY_CARD_LAYOUT_ADAPTATION;
  const T = L.table;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<rect width="${W}" height="${H}" fill="${CARD_COLOURS.ink}"/>`,
    TODAY_CARD_BACKDROP_ADAPTATION(W, H, hero),
    cardTopRowSvg(today.final ? TODAY_CARD_FINAL_ADAPTATION.label : 'TODAY', new Date(today.at), assets, W),
  ];
  out.push(text(L.side, L.title.baseline, 'TOP 10 BY KILLS', { size: L.title.size, fill: CARD_COLOURS.bone, weight: 800, family: CARD_DISPLAY_FAMILY_ADAPTATION, italic: true }));
  const m = today.total.matches;
  const p = today.total.players;
  out.push(text(L.side, L.sub.baseline, `${m} MATCH${m === 1 ? '' : 'ES'} · ${p} PLAYER${p === 1 ? '' : 'S'} · ${today.day} UTC`,
    { size: L.sub.size, fill: CARD_COLOURS.brass, tracking: L.sub.tracking }));

  const rows = today.top.slice(0, TODAY_CARD_ROWS_ADAPTATION);
  if (rows.length === 0) {
    out.push(text(W / 2, T.top + 5 * T.row, today.final ? TODAY_CARD_FINAL_ADAPTATION.empty : 'No matches yet today', { size: 44, fill: CARD_COLOURS.bone, anchor: 'middle', weight: 800, family: CARD_DISPLAY_FAMILY_ADAPTATION, italic: true }));
  } else {
    const head = { size: T.headSize, fill: L.muted, tracking: T.headTracking };
    out.push(text(T.pos, T.head, '#', head));
    out.push(text(T.name, T.head, 'PLAYER', head));
    out.push(text(T.kills, T.head, 'KILLS', { ...head, anchor: 'end' }));
    out.push(text(T.matches, T.head, 'MATCHES', { ...head, anchor: 'end' }));
  }
  rows.forEach((r, i) => {
    const y = T.top + i * T.row;
    const base = y + T.row * 0.68;
    const lead = i === 0;
    if (i % 2 === 1) out.push(`<rect x="${n(L.side - 12)}" y="${n(y)}" width="${n(W - 2 * L.side + 24)}" height="${T.row}" fill="${CARD_COLOURS.bone}" fill-opacity="${L.shade}"/>`);
    const fill = lead ? CARD_COLOURS.brass : CARD_COLOURS.bone;
    out.push(text(T.pos, base, String(i + 1), { size: T.size + 4, fill: lead ? CARD_COLOURS.brass : L.muted, weight: 800, family: CARD_DISPLAY_FAMILY_ADAPTATION, italic: true }));
    out.push(nameCellSvg({ medal: r.medal, tag: r.tag, name: r.name }, T.name, base, { size: T.size, maxWidth: T.nameWidth, assets }));
    out.push(text(T.kills, base, String(r.kills), { size: T.size, fill, anchor: 'end', weight: lead ? 700 : 400 }));
    out.push(text(T.matches, base, String(r.matches), { size: T.size, fill, anchor: 'end' }));
  });
  out.push('</svg>');
  return out.join('');
}
