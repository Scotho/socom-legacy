import { listMaps, mapArchiveId, type AssetSource, type HttpAssetSource, type MapInfo } from '@s2u/archive';
import type { DiscExtractRecord } from './discExtract';
import type { KeptDiscCheck } from './discExtractRecord';
import { modOverridesActive } from './mods/override';

/**
 * A dropped disc's map list and what would not read in it (PL-11, wave-1 B13's carry-over). `listMaps` offers an
 * archive that will not name itself under its id and hands the reason to `onProblem`; the worker collects those here
 * and sends them with the list, so the page can say which archive failed and why instead of offering it silently.
 * No game behaviour: the page's robustness rule (each failure named, the rest still drawn).
 */

/** One archive `listMaps` could not name: its disc path and the reader's own words. */
export interface IndexProblem { path: string; message: string }

/** Lists a source's maps (`listMaps`), keeping every archive's reason for not naming itself. */
export async function listDiscMaps(source: AssetSource): Promise<{ maps: MapInfo[]; problems: IndexProblem[] }> {
  const problems: IndexProblem[] = [];
  const maps = await listMaps(source, (path, message) => problems.push({ path, message }));
  return { maps, problems };
}

/** A served tree's maps, named by its index, and the maps a mod adds to it (`./mods/override`), named from their own archives. */
export async function listServedMaps(source: HttpAssetSource): Promise<{ maps: MapInfo[]; problems: IndexProblem[] }> {
  const maps = await source.maps();
  if (!modOverridesActive()) return { maps, problems: [] };
  const served = new Set(maps.map((m) => m.path));
  const paths = (await source.list()).filter((p) => mapArchiveId(p) !== null && !served.has(p));
  const added = await listDiscMaps({ list: async () => paths, read: (path) => source.read(path) });
  return { maps: [...maps, ...added.maps], problems: added.problems };
}

/** `RUN/MP7.ZDB` -> `MP7.ZDB`; the reason without the path when the reader already led with it. */
function problemText({ path, message }: IndexProblem): string {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const reason = message.startsWith(`${path}: `) ? message.slice(path.length + 2) : message;
  return `${file} unreadable: ${reason}`;
}

/**
 * What the page does with a map list. `open` is false when not one archive named itself (every map would fail to
 * load the same way): the disc page stays up and says why. `note` is the disc page's status line --
 * `listed N of M maps; MP7.ZDB unreadable: ...` -- or null when every archive read; `diagnostics` are the same
 * reasons one a line, for the diagnostics list beside each map's own.
 */
export function indexVerdict(maps: MapInfo[], problems: IndexProblem[]): { open: boolean; note: string | null; diagnostics: string[] } {
  const diagnostics = problems.map(problemText);
  if (problems.length === 0) return { open: maps.length > 0, note: null, diagnostics };
  const named = maps.length - new Set(problems.map((p) => p.path)).size;
  return { open: named > 0, note: `listed ${named} of ${maps.length} maps; ${diagnostics.join('; ')}`, diagnostics };
}

/** What `discOpened` asks of the page (`./ui`'s `Ui`). */
export interface DiscPage {
  hideDiscPage(): void;
  toast(text: string): void;
}

/**
 * The disc opened: the disc page comes down -- and its status line with it, so the `listed N of M maps; X unreadable:
 * ...` note is said again where the visitor now looks, the toast over the map (the diagnostics list keeps it for good).
 */
export function discOpened(page: DiscPage, note: string | null): void {
  page.hideDiscPage();
  if (note) page.toast(note);
}

/**
 * What the page opens on once the renderer is up (`main.ts` `boot`; review 2, m-15). `served`: `?devmode` names a served
 * tree; `hasServed`: it answers; `pendingIso`: a disc dropped while the page came up is still indexing; `opened`: a
 * source is open already. The disc page is offered whenever nothing is served -- a pending disc too, so its failure has
 * the page to be said on (its success takes the page down, `discOpened`); with the served tree a pending disc wins.
 */
export function bootSource(served: boolean, hasServed: boolean, pendingIso: boolean, opened: boolean): 'served' | 'offer-disc' | 'wait' {
  if (opened) return 'wait';
  if (served && hasServed) return pendingIso ? 'wait' : 'served';
  return 'offer-disc';
}

/** What `bootChoice` asks of the page, each read when it is needed: a disc may be chosen while the page comes up. */
export interface BootParts {
  /** `?devmode` names a served tree, and whether it answers. */
  served: boolean;
  hasServed(): Promise<boolean>;
  /** A disc was chosen on this visit (its check may still run, or have refused it); its maps are being listed; a source is open. */
  choosing(): boolean;
  pending(): boolean;
  opened(): boolean;
  /** The check of the disc kept in this browser (`./discExtractRecord` `checkKeptDisc`); null, never looked for (the replay viewer's frame). */
  kept: (() => Promise<KeptDiscCheck>) | null;
  /** The check is slow (`KEPT_LOOK_WAIT_MS_ADAPTATION`), or will never answer: the disc page is offered while it runs. */
  slow(): void;
}

/** How long the test room says it is reading the kept disc before it offers the disc page too. Chosen, not measured. */
export const KEPT_LOOK_WAIT_MS_ADAPTATION = 5000;

/**
 * TESTROOM-KEPT-DISC (LATER 2469): `bootSource` with the disc kept in this browser before the disc page: where the page
 * would ask for a disc and none was chosen on this visit, a disc kept whole is opened instead. A disc chosen while the
 * check runs wins over it, as does the served tree. A storage that never answers does not keep the way in from the visitor
 * (`slow`); the check's answer still counts when it comes. A browser adaptation.
 */
export async function bootChoice(p: BootParts): Promise<'served' | 'offer-disc' | 'wait' | { kept: DiscExtractRecord }> {
  const hasServed = p.served ? await p.hasServed() : false;
  const now = (): ReturnType<typeof bootSource> => bootSource(p.served, hasServed, p.pending(), p.opened());
  const asks = (): boolean => now() === 'offer-disc' && !p.pending() && !p.choosing();
  if (!p.kept || !asks()) return now();
  const offer = setTimeout(() => { if (asks()) p.slow(); }, KEPT_LOOK_WAIT_MS_ADAPTATION);
  const found = await p.kept().catch(() => null);
  clearTimeout(offer);
  return found?.state === 'whole' && found.record && asks() ? { kept: found.record } : now();
}
