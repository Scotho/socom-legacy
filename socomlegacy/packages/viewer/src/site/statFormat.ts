/**
 * LATER 1798 stage 1 (the leaderboards refactor; product track, OT.R53, a browser adaptation throughout): the stats
 * pages' figure formatters in one place, gathered from the leaderboard's own copies (`leaderboard/leaderboardPage.ts`
 * before 1798). Nothing here is the game's: these are how our site writes a figure. A leaf module (no imports), so any
 * stats page may take it without reaching a game module.
 */

/** A count, rounded, with the en-US thousands separator. */
export const int = (v: number): string => Math.round(v).toLocaleString('en-US');

/** LCM-LB (the design review's item 8): a headshot % to one decimal everywhere, so a column's figures align. */
export const hsText = (v: number): string => `${v.toFixed(1)}%`;

/** LCM-LB: an accuracy (hit %) whole. */
export const accText = (v: number): string => `${Math.round(v)}%`;

/** A kills-per-death ratio to two decimals. */
export const kdText = (v: number): string => v.toFixed(2);

/**
 * DAY-STILLS: a map's still at `<api>maps/<STEM>[/<variant>]/still.png` (central falls back to the night one for an
 * unknown variant). `api` is the site's API base, ending in `/`.
 */
export const stillUrl = (api: string, stem: string, variant?: string): string => `${api}maps/${stem}${variant ? `/${variant}` : ''}/still.png`;
