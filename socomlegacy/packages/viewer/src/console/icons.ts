/**
 * The console launcher's marks and pad glyphs, as the S2U Briefing design system's "Console launcher" prototype draws
 * them (its `P` paths, `ico`, `GLYPH`, `btn`, `DP`, `dpad`, `shoulder`, `shoulders`, `esc`; RB-29 drew the brand as
 * the logo image, and RB-45 took the prototype's `EMBLEM` out). The design's own set, kept apart from the modern
 * launcher's (`../modern/icons`). A browser adaptation with no original (the project's launcher page, OT.R28): nothing
 * of the game is drawn.
 */
import { DP, GLYPH, ICON_PATHS, type FaceButton as GlyphFaceButton, type IconName as GlyphIconName } from '../site/glyphs';
export const P = ICON_PATHS;

export type IconName = GlyphIconName;

export const ico = (n: IconName, cls = ''): string => `<svg class="cx-ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;

export { GLYPH };

export type FaceButton = GlyphFaceButton;

export const btn = (k: FaceButton): string =>
  `<span class="cx-btn cx-btn--${k}" data-menu-glyph="${k}" aria-hidden="true"><svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="11"/>${GLYPH[k]}</svg></span>`;



/** The D-pad with the live pair filled: `h` left / right, `v` up / down. */
export const dpad = (dir: 'h' | 'v'): string =>
  `<svg class="cx-dpad" data-menu-axis="${dir}" viewBox="0 0 28 28" aria-hidden="true">${(Object.keys(DP) as (keyof typeof DP)[]).map((k) => `<path class="${(dir === 'h') === (k === 'left' || k === 'right') ? 'on' : 'off'}" d="${DP[k]}"/>`).join('')}</svg>`;

export const shoulder = (k: string): string => `<span class="cx-shoulder ${/2$/.test(k) ? 'is-trigger' : ''}" data-menu-glyph="${esc(k.toLowerCase())}"><span class="cx-label">${k}</span></span>`;

export const shoulders = (ks: string): string => `<span class="cx-shoulders" aria-hidden="true">${ks.split(' ').map(shoulder).join('')}</span>`;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** Markup-escapes a server or card string before it is drawn. */
export const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, (c) => ESC[c] ?? c);
