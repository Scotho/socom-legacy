import type { KitTable } from '@s2u/scene';
import type { HudElement, HudSources, HudSpectatorView } from './hudLayout';
import type { SeatHud } from './replay/seatHud';

/**
 * POV_HUD_ADAPTATION (product track; a browser adaptation with no original: a console's spectator sees `CSpectatorInfo`, not
 * the player's own HUD; the owner, 2026-12-22, LATER 3235): in a REPLAY's player's view the page's one HUD draws the watched
 * player's weapon box, compass, stance, zoom line, hold bar and teammates' names. The values are the recording's
 * (`./replay/seatHud`); the drawing is the walker's own -- the same `Hud`, the same setters, the same layout -- and the
 * view only stops hiding those elements (`HudSpectatorView.shows`).
 *
 * Only there: `watchedSeatHud` answers for a client with `seatHud` (`ReplayClient`'s alone) on a frame the player's view was
 * drawn. The follow, scenic and free cameras, live watching and the dead get null, and nothing below runs.
 *
 * Left out, as no recording holds them: the fire mode (the row is not drawn), the button prompts, the small message lines,
 * the scope's range, a turret's ammunition, his open menus and his own TEAMMATE NAMES setting (the viewer's applies).
 */
export const POV_HUD_ADAPTATION = 'a replay\'s player\'s view draws the watched player\'s own HUD' as const;

/** What the view draws of the walker's HUD whatever the recording holds: all of it is in every snapshot or the bomb's word. */
const ALWAYS: readonly HudElement[] = ['compass', 'marks', 'stance', 'zoom', 'holdBar'];
const BARE: ReadonlySet<HudElement> = new Set(ALWAYS);
/** With the item in his hand known: the box and its icon. */
const ICON: ReadonlySet<HudElement> = new Set<HudElement>([...ALWAYS, 'panel', 'icon']);
/** And with its count known: the numbers. */
const FULL: ReadonlySet<HudElement> = new Set<HudElement>([...ICON, 'rounds', 'mags']);

/** What `watchedSeatHud` reads of a page's `NetPage` (structural). */
export interface PovHudPage {
  client: object;
  spectator: { mode: string; target: number | null; pov?: boolean; povShown?: boolean };
}

/** The watched player's HUD this frame, or null where this page draws none (the module's doc). */
export function watchedSeatHud(page: PovHudPage | null, table: KitTable | null): SeatHud | null {
  const s = page?.spectator;
  if (!page || !s || s.mode !== 'follow' || s.target === null || s.pov !== true || s.povShown !== true) return null;
  const client = page.client as { seatHud?(id: number, table: KitTable | null): SeatHud | null };
  return typeof client.seatHud === 'function' ? client.seatHud(s.target, table) : null;
}

/** The view with the watched player's elements shown; the view itself where there is none to show. */
export function povHudView(view: HudSpectatorView | null, seat: SeatHud | null, icon: string | null): HudSpectatorView | null {
  if (!view || !seat) return view;
  return { ...view, shows: icon === null ? BARE : seat.ammo ? FULL : ICON };
}

/** The slice of `Hud` the feed sets: the walker's own setters. */
export interface PovHudSink {
  feed(src: HudSources): void;
  setWeaponIcon(icon: string): void;
  setFireModeRow(on: boolean): void;
  setStanceAt(stance: SeatHud['stance'], age: number | null): void;
}

/** Once a frame after the page's own feed (`MatchFirearm.feedHud`), which sets each of these again on the next. */
export function feedPovHud(hud: PovHudSink, seat: SeatHud, icon: string | null): void {
  if (icon !== null) hud.setWeaponIcon(icon);
  hud.setFireModeRow(false);                                      // not recorded, so not drawn
  hud.feed({
    magazine: seat.ammo ?? { rounds: 0, capacity: 0, spare: 0, reloading: false },   // unknown: its numbers are not in `shows`
    yaw: seat.yaw, position: seat.position, climb: null, nearby: null, range: null,
  });
  hud.setStanceAt(seat.stance, seat.stanceAge);
}
