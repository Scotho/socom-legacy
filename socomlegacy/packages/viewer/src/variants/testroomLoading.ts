import { mapArchiveId, mapVariant, type MapVariant } from '@s2u/archive';
import type { LoadingScreen } from '../loadingAssets';
import { withDayLoadingPicture, type DayPictures } from './dayPictures';
import { withVariantTitle } from './loadingTitle';

/**
 * LATER 1612 (product track: **a browser adaptation, display only**; the original has no Day maps, DAY.R1): the TEST
 * ROOM's own loading screen (`../main` `attachLoadingScreen`, the worker's screen for a load) dresses a Day load as the
 * lobby's does (`../lobbyMatch` `pageLobbyMatchScreen`): the Day map's own picture under the binding's picture name
 * (`./dayPictures` `withDayLoadingPicture`, DAY-PIC-OVERRIDE) and the variant's name in the title (`./loadingTitle`
 * `withVariantTitle`, DAY-TITLE). The load's variant is the test room's `?variant=` for that load (`./pickerOptions`
 * `loadVariantSearch`), taken by the same gate the switch applies before it asks for a profile (`./testroomSwitch`
 * `testroomVariant`: offline, `day` or `night`, a `MAP_VARIANTS` pair for the screen's map). The screen comes before the
 * map, so a profile that then fails to load leaves this screen dressed while the switch draws the map as decoded and
 * says so on its status line (a development instrument's corner, named here).
 */
export const TESTROOM_LOADING_DRESS_ADAPTATION = "the test room's loading screen names and pictures a Day load as the lobby's does" as const;

export interface TestroomLoadingOptions {
  /** The page is joining a real room: the switch refuses every variant there (DAY-3), so nothing is dressed. */
  online?: boolean;
}

/** The variant `search` asks for a load of `stem`, by the switch's gate (offline, a time, on the table); else null. */
export function testroomLoadingVariant(search: string, stem: string, opts: TestroomLoadingOptions = {}): MapVariant | null {
  if (opts.online) return null;
  const asked = new URLSearchParams(search).get('variant')?.trim().toLowerCase();
  if (asked !== 'day' && asked !== 'night') return null;
  return mapVariant(stem.toUpperCase(), asked) ? asked : null;
}

/**
 * The worker's loading screen for a test-room load, dressed for its variant (`testroomLoadingVariant`): the Day picture
 * (when served and in within `withDayLoadingPicture`'s bound) and the title; no variant, the very screen given. The screen
 * given is never changed.
 */
export async function dressTestroomLoading(screen: LoadingScreen, search: string, pictures: DayPictures,
  opts: TestroomLoadingOptions = {}): Promise<LoadingScreen> {
  const stem = mapArchiveId(screen.map);
  const variant = stem ? testroomLoadingVariant(search, stem, opts) : null;
  if (!variant) return screen;
  return withVariantTitle(await withDayLoadingPicture(screen, variant, pictures), variant);
}
