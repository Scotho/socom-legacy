/**
 * LCM-1 (product track, an adaptation): the card kit every card draws with -- the palette, the name cell
 * (`[medal] [TAG] Name`), the brand logo, the photo layer (a map shot toned and faded), the time label. SVG text for
 * resvg (`lobbyPreview.ts`). The look follows the owner's reference, `docs/specs/assets/live-cards/lobby-card.html`
 * (drawn 960 wide; the cards are 1200), with no drawn emblem, no "SOCOM II Legacy" text and no "SNAPSHOT" word.
 */
import type { CardAssets } from './assets';

/** An adaptation: the cards' colours, the reference's `--ink`, `--brass`, `--bone`, `--teal`, `--live`. */
export const CARD_COLOURS = { ink: '#030d10', brass: '#e1bd5f', bone: '#efe9dc', teal: '#8fd3dc', live: '#e3402f' } as const;

/** An adaptation: the longest name a cell draws, in code points (the review focus's 48). */
export const NAME_CELL_MAX_CODEPOINTS_ADAPTATION = 48;
/** An adaptation: the longest clan tag a cell draws, in code points. */
export const NAME_CELL_TAG_MAX_CODEPOINTS_ADAPTATION = 8;
/** An adaptation: a wide Oswald glyph's advance in em, so a cell's estimated width never undershoots and a row stays on its side. */
const NAME_CELL_ADVANCE_EM_ADAPTATION = 0.6;
/** An adaptation: the medal's square against the text size and the gap after it (the reference's `.md`: 17 px and 18 px at 18.5 px). */
const NAME_CELL_MEDAL_EM_ADAPTATION = 17 / 18.5;
const NAME_CELL_MEDAL_GAP_EM_ADAPTATION = 18 / 18.5;
/** An adaptation: Oswald's cap height in em, to centre the medal on the capitals. */
const NAME_CELL_CAP_EM_ADAPTATION = 0.72;
/** An adaptation: the tag's dim (the reference's `--dim`, bone at .55) and the weights (`.tg` 400, `.seat` 500). */
const NAME_CELL_TAG_OPACITY_ADAPTATION = 0.55;
const NAME_CELL_TAG_WEIGHT_ADAPTATION = 400;
const NAME_CELL_NAME_WEIGHT_ADAPTATION = 500;

/** An adaptation: the wordmark's aspect (`shared/brand/socom-legacy-wordmark.png`, 900 x 326) when its header cannot be read. */
const LOGO_FALLBACK_ASPECT_ADAPTATION = 326 / 900;

/** An adaptation: the reference's shot band (`.shot` height 58%) the tone's stops are drawn against. */
const PHOTO_REFERENCE_BAND_ADAPTATION = 0.58;
/** An adaptation: the reference's `.shot` filter, `saturate(.85) brightness(.85)`. */
const PHOTO_FILTER_ADAPTATION = { saturate: 0.85, brightness: 0.85 } as const;
/** An adaptation: the reference's `.tone` top-down ink fade, [offset of the card, ink opacity]. */
const PHOTO_TONE_DOWN_ADAPTATION: readonly (readonly [number, number])[] = [
  [0, 0.45], [0.16, 0.12], [0.3, 0.08], [0.4, 0.25], [0.48, 0.55], [0.54, 0.82], [0.6, 1],
];
/** An adaptation: the reference's `.tone` left-to-right ink fade, [offset of the width, ink opacity]. */
const PHOTO_TONE_ACROSS_ADAPTATION: readonly (readonly [number, number])[] = [[0, 0.72], [0.3, 0.35], [0.55, 0]];

/**
 * An adaptation (LCM-18b): the display face's family as resvg matches it -- the sfnt's own typographic family (name ID 16)
 * of `shared/fonts/saira-italic-800-latin.woff2`, the design system's "Saira Condensed" italic 800 (the owner's
 * `post-match-card.html`, `.map`). The CSS name matches no face in resvg, so that text fell back to upright Oswald.
 */
export const CARD_DISPLAY_FAMILY_ADAPTATION = 'Saira Thin ExtraCondensed';

/** An adaptation: the time label's zone, the owner's "<time> ET". */
const ET_ZONE_ADAPTATION = 'America/New_York';

export interface NameCell {
  medal: number; tag: string; name: string;
  /** LNS-G: a Forge guest's (a negative account id): the forge's mark in the medal's box, never a medal. */
  guest?: boolean;
}

/**
 * LNS-G (the owner in seat e4, 2026-11-12 ~02:25Z, on LNS's F2: "2. yes with a guest name (forge) symbol"; a players-card
 * mark only, product track): the forge's own row mark, the console's hammer (`viewer/src/console/icons.ts` `P.hammer`,
 * pinned equal by `cards.test.ts`) on its 24-unit grid, a stroked shape that reads without colour at Discord's sizes.
 */
export const FORGE_GUEST_MARK_PATH_ADAPTATION = '<path d="m14 6 4 4M12 4l4-1 5 5-1 4-3-3-9.5 9.5a1.4 1.4 0 0 1-2-2L15 7z"/>';
/** LNS-G: the mark's stroke on its 24-unit grid: a little over the console set's 1.6 (`console.css` `.cx-ico`), for the card's small size. */
const FORGE_GUEST_MARK_STROKE_ADAPTATION = 2;

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Drops control characters (they are not text a card can draw, and resvg refuses an SVG holding one). */
export function drawable(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, '');
}

function n(v: number): string {
  return String(Math.round(v * 100) / 100);
}

/** `[medal] [TAG] Name` from the baseline's left at (x, y): the medal at its asset (none for 0 or a missing file), the tag dim, the name cut to 48 code points and to `maxWidth`. */
export function nameCellSvg(c: NameCell, x: number, y: number, o: { size: number; maxWidth: number; assets: CardAssets }): string {
  const medal = !c.guest && c.medal >= 1 ? o.assets.medal(c.medal) : null;
  const box = o.size * NAME_CELL_MEDAL_EM_ADAPTATION;
  const textX = medal || c.guest ? x + box + o.size * NAME_CELL_MEDAL_GAP_EM_ADAPTATION : x;
  const advance = o.size * NAME_CELL_ADVANCE_EM_ADAPTATION;
  const room = Math.max(0, Math.floor((x + o.maxWidth - textX) / advance));
  const tagPoints = c.guest ? [] : [...drawable(c.tag)].slice(0, NAME_CELL_TAG_MAX_CODEPOINTS_ADAPTATION);   // LNS-G: a guest has no clan
  const tag = tagPoints.length ? `[${tagPoints.join('')}] ` : '';
  const tagLen = [...tag].length;
  const name = [...drawable(c.name)].slice(0, Math.min(NAME_CELL_MAX_CODEPOINTS_ADAPTATION, Math.max(0, room - tagLen))).join('');
  const parts: string[] = [];
  const top = y - (o.size * NAME_CELL_CAP_EM_ADAPTATION + box) / 2;
  if (medal) {
    parts.push(`<image href="${medal}" x="${n(x)}" y="${n(top)}" width="${n(box)}" height="${n(box)}" image-rendering="optimizeSpeed"/>`);
  } else if (c.guest) {
    parts.push(`<svg x="${n(x)}" y="${n(top)}" width="${n(box)}" height="${n(box)}" viewBox="0 0 24 24" fill="none" stroke="${CARD_COLOURS.bone}" `
      + `stroke-width="${FORGE_GUEST_MARK_STROKE_ADAPTATION}" stroke-linecap="round" stroke-linejoin="round">${FORGE_GUEST_MARK_PATH_ADAPTATION}</svg>`);
  }
  const spans: string[] = [];
  if (tag && tagLen <= room) {
    spans.push(`<tspan font-weight="${NAME_CELL_TAG_WEIGHT_ADAPTATION}" fill-opacity="${NAME_CELL_TAG_OPACITY_ADAPTATION}">${escapeXml(tag)}</tspan>`);
  }
  spans.push(`<tspan>${escapeXml(name)}</tspan>`);
  parts.push(`<text x="${n(textX)}" y="${n(y)}" font-family="Oswald" font-weight="${NAME_CELL_NAME_WEIGHT_ADAPTATION}" font-size="${n(o.size)}" fill="${CARD_COLOURS.bone}">${spans.join('')}</text>`);
  return parts.join('');
}

/** A PNG data URI's width and height from its header, or null. */
function pngSizeOfDataUri(uri: string): { width: number; height: number } | null {
  const m = /^data:image\/png;base64,(.{0,48})/.exec(uri);
  if (!m) return null;
  const head = Buffer.from(m[1]!, 'base64');
  if (head.length < 24 || head.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  const width = head.readUInt32BE(16);
  const height = head.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** The brand wordmark `width` wide at (x, y), its own aspect kept; nothing when the file is missing. */
export function logoSvg(a: CardAssets, x: number, y: number, width: number): string {
  if (!a.wordmark) return '';
  const size = pngSizeOfDataUri(a.wordmark);
  const height = size ? (width * size.height) / size.width : width * LOGO_FALLBACK_ASPECT_ADAPTATION;
  return `<image href="${a.wordmark}" x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}"/>`;
}

/** The SL mark, a `size` square at (x, y), where only a square fits; nothing when the file is missing. */
export function iconSvg(a: CardAssets, x: number, y: number, size: number): string {
  if (!a.icon) return '';
  return `<image href="${a.icon}" x="${n(x)}" y="${n(y)}" width="${n(size)}" height="${n(size)}"/>`;
}

function stops(list: readonly (readonly [number, number])[], scale: number): string {
  return list
    .map(([at, alpha]) => `<stop offset="${n(Math.min(1, at * scale))}" stop-color="${CARD_COLOURS.ink}" stop-opacity="${alpha}"/>`)
    .join('');
}

/**
 * The map shot over the top `bandFraction` of a `w` x `h` card, toned and faded into the ink as the reference's
 * `.shot`/`.tone`: the shot dimmed, an ink fade down to solid just past the band, and a fade in from the left.
 * Nothing when there is no shot (the card's plain ink shows).
 */
export function photoSvg(shot: string | null, w: number, h: number, bandFraction: number): string {
  if (!shot) return '';
  const band = h * bandFraction;
  const scale = bandFraction / PHOTO_REFERENCE_BAND_ADAPTATION;
  const { saturate, brightness } = PHOTO_FILTER_ADAPTATION;
  return '<defs>'
    + `<filter id="card-shot-tone" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="${saturate}"/>`
    + `<feComponentTransfer><feFuncR type="linear" slope="${brightness}"/><feFuncG type="linear" slope="${brightness}"/><feFuncB type="linear" slope="${brightness}"/></feComponentTransfer></filter>`
    + `<linearGradient id="card-tone-down" x1="0" y1="0" x2="0" y2="1">${stops(PHOTO_TONE_DOWN_ADAPTATION, scale)}</linearGradient>`
    + `<linearGradient id="card-tone-across" x1="0" y1="0" x2="1" y2="0">${stops(PHOTO_TONE_ACROSS_ADAPTATION, 1)}</linearGradient>`
    + '</defs>'
    + `<image href="${shot}" x="0" y="0" width="${n(w)}" height="${n(band)}" preserveAspectRatio="xMidYMid slice" filter="url(#card-shot-tone)"/>`
    + `<rect x="0" y="0" width="${n(w)}" height="${n(h)}" fill="url(#card-tone-down)"/>`
    + `<rect x="0" y="0" width="${n(w)}" height="${n(h)}" fill="url(#card-tone-across)"/>`;
}

const ET_FORMAT = new Intl.DateTimeFormat('en-US', { timeZone: ET_ZONE_ADAPTATION, hour: 'numeric', minute: '2-digit', hour12: true });

/** "9:41 PM ET": the owner's time label, Eastern time with its daylight saving. */
export function etTime(at: Date): string {
  return `${ET_FORMAT.format(at).replace(/\s+/g, ' ')} ET`;
}
