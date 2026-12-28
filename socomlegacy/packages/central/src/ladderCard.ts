/**
 * LIVE-3, LCM-4b (product track, OT.R53; a labelled adaptation, no original screen): the ladder's first page as a picture
 * for the Discord LIVE channels -- LCM.R9's TOP 10 table (`docs/specs/assets/live-cards/ladder-card.html`, drawn 960 x
 * 540; here 1200 x 675, each length x `CARD_MOCKUP_SCALE_ADAPTATION`) on the brand key art
 * (`shared/brand/socom-legacy-hero-clean.jpg`, original artwork; not a map still): the wordmark, a thin rule, "PLAYER
 * RANKING", the time at the right; "TOP 10" large, "OF <total> RANKED PLAYERS"; ten rows of position, the kit's name cell
 * (medal, dim [TAG], name), SCORE, KILLS, DEATHS, K/D and ROUNDS (won–lost), row 1 in brass, alternate rows faintly
 * shaded, no rules; no SL mark. Drawn on the card kit (`cards/kit.ts`) and rendered by `renderLobbyPng`. The rows are
 * the public view's (`/api/ladder`); no persona beyond the ladder's names and tags, no online state.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandDir, cardAssets, type CardAssets } from './cards/assets';
import { CARD_COLOURS, escapeXml, nameCellSvg, photoSvg } from './cards/kit';
import { CARD_BASELINE_EM_ADAPTATION, CARD_MOCKUP_SCALE_ADAPTATION, cardCentredBaseline, cardTopRowSvg } from './cards/playersCard';
import { lobbyStateHash } from './lobbyCard';

/** One public row of the ladder's first page. `tag` is the account's clan tag ('' with none; LCM-4b). */
export interface LadderTopRow {
  position: number;
  name: string;
  tag: string;
  score: number;
  kills: number;
  deaths: number;
  kd: number;
  roundsWon: number;
  roundsLost: number;
  medal: number;
}

/** LCM.R9: the picture is 1200 x 675, as the other cards. */
export const LADDER_PNG_SIZE = { width: 1200, height: 675 } as const;

/** A short cache key over the rows and the total (not a secret; `lobbyStateHash`'s FNV-1a), so a consumer refetches on change. */
export function ladderStateHash(rows: readonly LadderTopRow[], total: number): string {
  return lobbyStateHash(JSON.stringify([total, rows.map((r) => [r.position, r.name, r.tag, r.score, r.kills, r.deaths, r.kd, r.roundsWon, r.roundsLost, r.medal])]));
}

const S = CARD_MOCKUP_SCALE_ADAPTATION;
/** An adaptation (LCM.R9): the key art's file in the brand directory (`shared/brand/README.md`). */
const LADDER_HERO_FILE_ADAPTATION = 'socom-legacy-hero-clean.jpg';
/** An adaptation: the key art's band, the mockup's `.shot` height 60% (toned and faded into the ink by the kit's photo layer). */
const LADDER_HERO_BAND_ADAPTATION = 0.6;
/** An adaptation: "TOP 10" (the mockup's `.title`: 44 px left, 92 px top, 72 px at 700). */
const LADDER_TITLE_ADAPTATION = { left: 44 * S, top: 92 * S, size: 72 * S, weight: 700 } as const;
/** An adaptation: "OF <total> RANKED PLAYERS" (`.sub`: 48 px left, 170 px top, 15 px tracked .2em, bone at .8). */
const LADDER_SUB_ADAPTATION = { left: 48 * S, top: 170 * S, size: 15 * S, tracking: 0.2, opacity: 0.8 } as const;
/** An adaptation: the table (`table`: 34 px sides, 214 px top; `th` 13 px at 500 tracked .14em at .55, 8 px under; `td` 29 px rows, 17 px at 500, 8 px padding). */
const LADDER_TABLE_ADAPTATION = {
  side: 34 * S, top: 214 * S, headSize: 13 * S, headTracking: 0.14, headOpacity: 0.55, headPad: 8 * S, rowHeight: 29 * S, size: 17 * S, pad: 8 * S,
} as const;
/** An adaptation: row 1 (`tr.first td`: brass, 600, 19 px) and the alternate rows' shade (`tr:nth-child(even) td`: bone at .035). */
const LADDER_FIRST_ROW_ADAPTATION = { size: 19 * S, weight: 600, shade: 0.035 } as const;
/** An adaptation: the columns' right edges in the mockup's px (pos, then each number) and the name cell's left. */
const LADDER_COLUMNS_ADAPTATION = { pos: 76 * S, name: 92 * S, score: 560 * S, kills: 650 * S, deaths: 740 * S, kd: 820 * S, rounds: 918 * S } as const;
/** An adaptation: the room a name cell may take, up to the SCORE column's widest number (the mockup's auto layout). */
const LADDER_NAME_ROOM_ADAPTATION = 400 * S;
/** An adaptation: kills and deaths grouped by thousands as the mockup draws them ("2,140"); the score and rounds plain. */
const LADDER_GROUPING_ADAPTATION = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

function num(v: number): string {
  return String(Math.round(v * 100) / 100);
}

const heroes = new Map<string, string | null>();

/** The key art as a `data:` URI from the brand directory, read once; null when the file is missing (the card draws on ink). */
export function ladderHero(dir: string = brandDir()): string | null {
  if (heroes.has(dir)) return heroes.get(dir)!;
  const file = join(dir, LADDER_HERO_FILE_ADAPTATION);
  let uri: string | null = null;
  try {
    if (existsSync(file)) uri = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
  } catch {
    uri = null;
  }
  heroes.set(dir, uri);
  return uri;
}

/**
 * The TOP 10 card's background: the key art over the top `LADDER_HERO_BAND_ADAPTATION` of a `w` x `h` card, toned and
 * faded into the ink by the kit's photo layer; nothing without the key art. The lobby-cap fold: the today card's "TOP 10
 * BY KILLS" draws it too (the owner, 2026-11-11: "for the top 10 by kills, use the same background as our top 10").
 */
export function topTenBackdropSvg(w: number, h: number, hero: string | null = ladderHero()): string {
  return photoSvg(hero, w, h, LADDER_HERO_BAND_ADAPTATION);
}

/**
 * The SVG of the ladder's first page (LCM.R9): `rows` the board's top ten, `total` the board's size; an empty board
 * "NO ONE RATED YET". Every name and tag escaped and cut by the kit's name cell.
 */
export function ladderTopSvg(rows: readonly LadderTopRow[], total: number, at: Date, assets: CardAssets = cardAssets(), hero: string | null = ladderHero()): string {
  const { width: w, height: h } = LADDER_PNG_SIZE;
  const T = LADDER_TITLE_ADAPTATION;
  const U = LADDER_SUB_ADAPTATION;
  const B = LADDER_TABLE_ADAPTATION;
  const F = LADDER_FIRST_ROW_ADAPTATION;
  const C = LADDER_COLUMNS_ADAPTATION;
  const parts: string[] = [
    `<rect width="${w}" height="${h}" fill="${CARD_COLOURS.ink}"/>`,
    topTenBackdropSvg(w, h, hero),
    cardTopRowSvg('PLAYER RANKING', at, assets, w),
    `<text x="${num(T.left)}" y="${num(T.top + T.size * CARD_BASELINE_EM_ADAPTATION)}" font-family="Oswald" font-weight="${T.weight}" font-size="${num(T.size)}" fill="${CARD_COLOURS.bone}">TOP 10</text>`,
    `<text x="${num(U.left)}" y="${num(U.top + U.size * CARD_BASELINE_EM_ADAPTATION)}" font-family="Oswald" font-weight="400" font-size="${num(U.size)}" letter-spacing="${num(U.size * U.tracking)}" fill="${CARD_COLOURS.bone}" fill-opacity="${U.opacity}">OF ${Math.max(0, Math.trunc(total))} RANKED PLAYERS</text>`,
  ];
  const headBase = B.top + B.headSize * CARD_BASELINE_EM_ADAPTATION;
  const firstRow = B.top + B.headSize + B.headPad;
  if (rows.length === 0) {
    parts.push(`<text x="${num(w / 2)}" y="${num(firstRow + 5 * B.rowHeight)}" text-anchor="middle" font-family="Oswald" font-weight="700" font-size="${num(T.size)}" fill="${CARD_COLOURS.bone}">NO ONE RATED YET</text>`);
  } else {
    const head = (x: number, label: string, end = true): string =>
      `<text x="${num(x)}" y="${num(headBase)}"${end ? ' text-anchor="end"' : ''} font-family="Oswald" font-weight="500" font-size="${num(B.headSize)}" letter-spacing="${num(B.headSize * B.headTracking)}" fill="${CARD_COLOURS.bone}" fill-opacity="${B.headOpacity}">${label}</text>`;
    parts.push(head(C.name, 'PLAYER', false), head(C.score, 'SCORE'), head(C.kills, 'KILLS'), head(C.deaths, 'DEATHS'), head(C.kd, 'K/D'), head(C.rounds, 'ROUNDS'));
    rows.slice(0, 10).forEach((r, i) => {
      const first = i === 0;
      const top = firstRow + i * B.rowHeight;
      const size = first ? F.size : B.size;
      const weight = first ? F.weight : 500;
      const colour = first ? CARD_COLOURS.brass : CARD_COLOURS.bone;
      const base = cardCentredBaseline(top + B.rowHeight / 2, size);
      if (i % 2 === 1) parts.push(`<rect x="${num(B.side)}" y="${num(top)}" width="${num(w - 2 * B.side)}" height="${num(B.rowHeight)}" fill="${CARD_COLOURS.bone}" fill-opacity="${F.shade}"/>`);
      const cell = (x: number, v: string, w2 = weight, c = colour): string =>
        `<text x="${num(x)}" y="${num(base)}" text-anchor="end" font-family="Oswald" font-weight="${w2}" font-size="${num(size)}" fill="${c}">${escapeXml(v)}</text>`;
      parts.push(cell(C.pos, String(r.position), 600, CARD_COLOURS.brass));
      const name = nameCellSvg({ medal: r.medal, tag: r.tag, name: r.name }, C.name, base, { size, maxWidth: LADDER_NAME_ROOM_ADAPTATION, assets });
      // row 1's name in brass (LCM.R9): the kit draws a cell in bone; only its text's fill is changed here
      parts.push(first ? name.replace(`fill="${CARD_COLOURS.bone}"`, `fill="${CARD_COLOURS.brass}"`) : name);
      parts.push(
        cell(C.score, String(r.score)),
        cell(C.kills, LADDER_GROUPING_ADAPTATION.format(r.kills)),
        cell(C.deaths, LADDER_GROUPING_ADAPTATION.format(r.deaths)),
        cell(C.kd, r.kd.toFixed(2)),
        cell(C.rounds, `${r.roundsWon}–${r.roundsLost}`),
      );
    });
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`;
}
