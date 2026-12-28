import { windowSettings } from './pageStore';

/**
 * S2U-322 (LATER 3180; product track, **a browser adaptation** with no original: the console has no address bar). The menu
 * router (`./menuRoutes`, OT.R10) keeps the address on the menu it shows, so a page loaded later at `/main/online/...` may
 * be a link someone followed or only the address this browser's own last visit left behind. The two look the same; what
 * tells them apart is who wrote them:
 * - an entry with the router's state (a reload, a restored tab): the router's own, unless it is marked `followed` -- the
 *   router marks the entry a page was opened on, and the menus moving on writes an entry without the mark;
 * - an entry with no state (a new tab, the page reopened from the address): one of the last menu places this browser wrote
 *   itself, or a screen on the way to one, kept here -- unless the browser says the page was opened from another site
 *   (`document.referrer`), which is a link whatever is kept.
 * Only the menu's place is kept (`main/online/dnas`): never the query, a lobby link's id, a name, or anything of the
 * session. The launcher's "Skip menu" reads it (`./console/skipMenu` `leftBehind`); nothing of the game does.
 *
 * A limit: a link to a place this browser itself left lately, opened from an app or a page that sends no referrer, reads as
 * left behind. It matters only to a signed-in player with "Skip menu" on, who then goes ONLINE.
 */
export const MENU_ADDRESS_SLOT = 's2u.menu.left.v1';

/** How many places are kept, the last written first: enough for one visit's way through the online menus. */
export const MENU_ADDRESS_MAX = 8;

function places(win: object): string[] {
  try {
    const v: unknown = JSON.parse(windowSettings(win)?.get(MENU_ADDRESS_SLOT) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MENU_ADDRESS_MAX) : [];
  } catch { return []; }
}

/** The page wrote the menu place `segments` into its own address. */
export function rememberMenuAddress(win: object, segments: readonly string[]): void {
  if (!segments.length) return;
  const place = segments.join('/');
  const held = places(win);
  if (held[0] === place) return;
  windowSettings(win)?.set(MENU_ADDRESS_SLOT, JSON.stringify([place, ...held.filter((p) => p !== place)].slice(0, MENU_ADDRESS_MAX)));
}

/** Whether the browser says the page was opened from another site. */
function openedFromElsewhere(win: object): boolean {
  const { document: doc, location: loc } = win as Partial<Pick<Window, 'document' | 'location'>>;
  if (!doc?.referrer || !loc) return false;
  try { return new URL(doc.referrer).origin !== loc.origin; } catch { return false; }
}

/** Whether `segments` is a menu place this browser's page wrote itself lately, or a screen on the way to one. */
export function wroteMenuAddress(win: object, segments: readonly string[]): boolean {
  if (!segments.length || openedFromElsewhere(win)) return false;
  const place = segments.join('/');
  return places(win).some((p) => p === place || p.startsWith(`${place}/`));
}
