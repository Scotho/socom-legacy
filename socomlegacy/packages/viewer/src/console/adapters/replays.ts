import { mapVariantLabel } from '@s2u/archive/mapNames';
import { accountServiceBase, replayDevDoors } from '../../connectHost';
import {
  accountReplaySource, durationText, httpReplaySource, nextCursor, ownPlayerOf, replayKey, ReplayListError, type ReplayEntry, type ReplayListFailure,
  type ReplayListSource,
} from '../../modern/replays/data';
import type { ReplayStage, ReplayStageContext } from '../../modern/replays/stage';   // LUI-20: `mountReplayWatch`'s context
import { mountReplayMenu } from '../../modern/replays/replayMenu';
import { MU_REPLAY_JUMP_SECONDS_ADAPTATION, TRANSPORT_ACT_EVENT, type TransportAction } from '../../modern/replays/transport';
import { VIEWER_PAD_MASKED, VIEWER_PAD_WORLD, type ReplayWatchPad, type ViewerPadAct } from '../../modern/replays/viewerKeys';
/** LUI-22: the standard mapping's Cross (`../input` `PADMAP` 0), masked once for the world after it entered it. */
const PAD_CROSS = 0;
import { mountReplayViewer, REPLAY_LIST_FAILURE_WORDS, resultWords, type ReplayViewer, type ReplayViewerOptions } from '../../modern/replays/view';
import { pageSession, type ModernSession } from '../../modern/session';
import type { ReplayListRow } from '../render/replays';
import type { Adapters, Button, DiscState, ReplayRow, ReplaysMore, ReplaysView, ReplayWatch } from '../state';
// RV2-04 (RV2.R4): the viewer's chrome is the console's -- its own sheet, loaded with the viewer on the console's
// tokens (`../replay.css`); RV2-05's transport loads its own (`../replay-transport.css`). The viewer draws no MU class
// or mark since (RV2-08). The MU layer's tokens (scoped to `[data-modern]`) and controls (`.mu-*`) stay imported here
// all the same: the in-game overlay's Report (`../../modern/report`, `.mu-button` under its host's `data-modern`,
// `../../modern/overlay`) reaches them only through this module (the overlay's adapters, `./index`), so they move
// with a change there, not here.
import '../replay.css';
import '../../modern/tokens.css';
import '../../modern/modern.css';

/**
 * The console launcher's replays (slice 2, part h): the signed-in account's recorded matches from the match server's
 * `GET /replays?mine=1` with the session's ticket as the bearer -- the account's own, not central's public listing of
 * every replay (REPLAYS-MINE, the owner 2026-11-12) -- (`../../modern/replays/data` `httpReplaySource`, at the account
 * requests' base, as the modern Replays section asks it; MU-10), newest first. Signed out nothing is asked and the
 * category says "Sign in to see your replays"; the three failures (no answer, no replays kept on this server, refused)
 * are said in the Replays section's words (`../../modern/replays/view` `REPLAY_LIST_FAILURE_WORDS`), each with a retry. A row is
 * what the record holds -- the map's stem, the rules, when (the recording's own UTC start), its length, its players,
 * and (RV-4, the RV-12 review) its result when the record holds one, in the Replays section's words (`resultWords`) --
 * and nothing it does not. Watching needs the disc (the section's lock). A browser adaptation with no original
 * (OT.R28).
 *
 * **CX-15 (RV-12, web sprint 39): Watch.** The list keeps each row's whole record (`ReplayEntry`), and `watch` opens it
 * in the Replays section's own viewer (`../../modern/replays/view` `mountReplayViewer`: the match's world framed through
 * the stage, the transport, the roster, the cameras, the crumb's Back) over the console page -- a layer in the console's frame over
 * its stage (`VIEWER_LAYER`, `../console.css`), the header and the legend kept; no navigation (CX.R2). The stage reads
 * the disc the page opened (`../../discPrompt` `openedDiscRequest`, which the console's disc adapter's reads keep).
 * While it is open the console's pad reaches it through `ReplayWatch.press`: the D-pad walks its controls in their order
 * (the viewer's crumb Back and cameras, the seek bar, the transport's buttons), the seek bar's left and right jump by its pad
 * step (`data-pad-step`, as the page walker steps a range), Cross presses the focused one; the legend names it
 * (`focused`). The keyboard is a development build's only (CX.R6, OT.R29): in a release build no key reaches the viewer
 * and the keys that would press its controls or move its range by the browser's own defaults are prevented
 * (`RELEASE_PREVENTED`), never with Ctrl, Meta or Alt held -- the browser's shortcuts (reload, find, zoom, back) and Tab
 * stay the browser's;
 * in a development build its own keys work (the transport's, Escape for Back) and a key it took is not the console's too.
 *
 * **Paging (RV-4 on the release path; the sprint 39 close review's item 1).** The route answers at most its cap a page
 * (`REPLAYS_LIST_MAX_PLACEHOLDER`, `packages/central/src/replay/http.ts`) and, with more after it, a cursor
 * (`../../modern/replays/data` `nextCursor`), as the Replays section pages (`../../modern/replays/view` `loadMore`).
 * While a cursor stands the view says so (`more`), and `more()` asks the source's `more` for the next page (a source
 * with none, the route at the account requests' base, as the section's `ownRoute`), once at a time; the page is
 * appended, deduped by id, in the server's order. A failed page keeps the rows read and says the failure in the
 * section's words; asked again, it is the retry. A refresh or a sign-in change starts again from the first page and
 * drops a page still being read. No room filter: the console's design has none (research 276 §13; the section's only).
 */

/**
 * The Replays section's failure words, its title and its line -- read from the section's own table
 * (`../../modern/replays/view` `REPLAY_LIST_FAILURE_WORDS`; MU2-13: one table, the console's copy gone).
 */
const FAILURE_WORDS: Readonly<Record<ReplayListFailure, readonly [string, string]>> = {
  unreachable: [REPLAY_LIST_FAILURE_WORDS.unreachable[1], REPLAY_LIST_FAILURE_WORDS.unreachable[2]],
  'not-kept': [REPLAY_LIST_FAILURE_WORDS['not-kept'][1], REPLAY_LIST_FAILURE_WORDS['not-kept'][2]],
  refused: [REPLAY_LIST_FAILURE_WORDS.refused[1], REPLAY_LIST_FAILURE_WORDS.refused[2]],
};

/** CX-15: the attribute of the viewer's layer over the console's stage (`../console.css`). */
export const VIEWER_LAYER = 'data-cx-viewer';

/**
 * LUI-16 (docs/plans/2026-12-09-launcher-submenus.md, "Replay viewer"): the mark of the launcher's own layer, under which
 * the viewer fills the stage inside the safe margins in its wide layout (`../replay.css`, the LUI-16 block). The public
 * replay page's layer (`../render/replayPublic.ts`) does not carry it and keeps its layout. A browser adaptation.
 */
export const VIEWER_FULL_STAGE = 'data-full-stage';

/**
 * CX-15 (the RV-12 delta reviews): the keys whose browser default presses a focused control (Space, Enter) or moves the
 * seek bar's range (the arrows, Home, End, Page Up, Page Down): a release build prevents these in the viewer, and only
 * these, and never with Ctrl, Meta or Alt held (`../input`'s keymap's own rule), so the browser's shortcuts stay its own.
 */
const RELEASE_PREVENTED = new Set([' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/** CX-15: what the console's D-pad walks in the viewer: its native controls (the page walker's `PAD_WALKED`, as the viewer holds them). */
const WALKED = 'button, input';

/**
 * RV2-04 (RV2.R4): the pad's ring on the control the console's D-pad stands on in the viewer -- the cx layer's own
 * `.is-focused` (shared/ds `components.css`, `:root[data-input="pad"] .is-focused`; the seek bar's band in
 * `../replay.css`), no longer the MU layer's `.is-pad-focused`.
 */
const PAD_RING = 'is-focused';

export type LiveReplays = Adapters['replays'] & Required<Pick<Adapters['replays'], 'view' | 'more' | 'watch' | 'watching'>> & { dispose(): void };

export interface ReplaysDeps {
  source?: ReplayListSource;
  session?: ModernSession;
  /** CX-15: where Watch opens a replay; absent, the viewer's own (the match's world, `../../modern/replays/worldStage`). */
  stage?: ReplayStage;
  /** CX-15: the viewer's frame scheduler; absent, the page's `requestAnimationFrame`. */
  frame?: (run: () => void) => void;
  /** CX-15: the page the viewer opens over; absent, the window's. */
  doc?: Document;
  /**
   * CX-15 (CX.R6): whether a key reaches the viewer; absent, true -- RVK-B (LATER 966, V21.R7; the owner, 2026-11-12: "The
   * replay mode should be fully navigable with keyboard and mouse. Every view."): the viewer's keys in every build (was a
   * development build's only, OT.R29's fold). False: the layer stops and prevents a release's keys as before (`stopAll`).
   */
  keyboard?: boolean;
  /** CX-15: the disc's state, for the viewer's lock words; absent, never "being read". */
  disc?: () => DiscState;
  /**
   * LUI-8: with no `source`, whether the list covers the profiles saved in this browser (`accountReplaySource`, the
   * remember cookies sent); absent, true -- the console page. False, the account's own list (`httpReplaySource`, no
   * cookie), as before LUI-8: the in-game overlay (`./index` `overlayAdapters`; MU2-12 keeps it quiet in a match).
   */
  savedProfiles?: boolean;
}

export function liveReplays(notify: () => void, deps: ReplaysDeps = {}): LiveReplays {
  const win = globalThis.window;
  const dev = (import.meta.env as Record<string, unknown> | undefined)?.['DEV'] === true;   // as `../../modern/session`'s
  const base = accountServiceBase(win.location.search, win.location, dev);
  // LUI-8 (LATER 2236): the signed-in profile and the profiles saved in this browser (`/account/replays`; a central
  // without it, `/replays?mine=1` as before: `accountReplaySource`)
  const source = deps.source ?? (deps.savedProfiles === false ? httpReplaySource(base) : accountReplaySource(base));
  const session = deps.session ?? pageSession();
  const keyboard = deps.keyboard ?? true;                                                    // RVK-B: every build's
  let view: ReplaysView = { kind: 'signed-out' };
  /** CX-15: each listed row's whole record, by id (Watch opens it); SA-9b: by `replayKey`, two hosts' equal ids apart. */
  let records = new Map<string, ReplayEntry>();
  let gen = 0;
  let current: ReplayWatch | null = null;
  /** RV-4: the rows read, the cursor of the page after them (null: the end), and that page's state. */
  let rows: ReplayRow[] = [];
  let cursor: string | null = null;
  let more: ReplaysMore = { kind: 'idle' };
  /** RV-4: the route at the account requests' base, for a source with no `more` of its own (the section's `ownRoute`). */
  let ownRoute: ReplayListSource | null = null;

  // SA-9b: a row's `id` is its key (`replayKey`), what the console hands back to `watch`.
  const rowOf = (r: ReplayEntry): ReplayListRow => ({
    // MN-1 (OT.R113): the map named (`@s2u/archive` `mapVariantLabel`, REPLAY-MAP-VARIANT: a Day match as Day), never its stem; the key keeps the stem.
    // REPLAY-STILL-STEM: the stem kept beside the name, for the drawer's still (MN-1 had left the stem test nothing to match).
    id: replayKey(r), map: mapVariantLabel(r.map, r.variant), stem: r.map, rules: r.rules, when: r.startedAt.slice(0, 16).replace('T', ' '),
    length: durationText(r.seconds), players: r.players.length, names: r.players.map((p) => p.name).join(', '),
    ...(r.variant ? { variant: r.variant } : {}),                                  // DAY-STILLS: the drawer's variant still
    // RV-4 (the RV-12 review): the record's result, when it holds one, as the section's card says it.
    ...(r.result ? { result: resultWords(r.result), end: r.result.matchOver ? 'match-over' as const : 'cut-short' as const } : {}),
    // LUI-7 (the Replays list on the Browse template): what the record holds for the card's strip and the row's result --
    // the rounds each side won and the rounds played -- and the side the listing names for the signed-in account.
    ...(r.result ? { wins: { seal: r.result.wins.seal, terrorist: r.result.wins.terrorist }, rounds: r.result.round } : {}),
    ...sideOf(r),
    // LUI-7 (the coordinator's clip 2): the names as a list, and the account's name when it played, for the card's Players.
    roster: r.players.map((p) => p.name),
    ...meOf(r),
    started: r.startedAt,                                          // LUI-19: joins the row to its stored match
  });
  /**
   * LUI-7: the signed-in account's name, when the listing names it among the players. LUI-8: else the saved profile the
   * row names that played it (`ownPlayerOf`, `/account/replays`' profiles), the one reading it all the same.
   */
  const meOf = (r: ReplayEntry): { me?: string } => {
    const own = ownPlayerOf(r, session.account()?.name);
    return own ? { me: own.name } : {};
  };
  /** LUI-7: that player's side in the record (LUI-8: `ownPlayerOf`, as `meOf`); none named or unknown, none. */
  const sideOf = (r: ReplayEntry): { side?: 'seal' | 'terrorist' } => {
    const team = ownPlayerOf(r, session.account()?.name)?.team;
    return team === 'seal' || team === 'terrorist' ? { side: team } : {};
  };
  /** The `ok` view over the rows read; `more` while a cursor stands. */
  const okView = (): ReplaysView => ({ kind: 'ok', entries: rows, ...(cursor !== null ? { more } : {}) });

  const load = (): Promise<void> => {
    const ticket = session.state() === 'signed-in' ? session.ticket() : null;
    const mine = ++gen;
    cursor = null;
    more = { kind: 'idle' };
    rows = [];
    if (!ticket) { view = { kind: 'signed-out' }; records = new Map(); notify(); return Promise.resolve(); }
    view = { kind: 'loading' };
    notify();
    return source.list(ticket).then((list) => {
      if (mine !== gen) return;
      records = new Map(list.map((r) => [replayKey(r), r]));
      rows = list.map(rowOf);
      cursor = nextCursor(list);
      view = okView();
      notify();
    }, (e: unknown) => {
      if (mine !== gen) return;
      const [title, words] = FAILURE_WORDS[e instanceof ReplayListError ? e.kind : 'refused'];
      view = { kind: 'failed', title, words };
      records = new Map();
      notify();
    });
  };

  /** RV-4: the page after the rows read, appended (deduped by id); the rows kept whatever it answers; once at a time. */
  const loadMore = (): Promise<void> => {
    const ticket = session.state() === 'signed-in' ? session.ticket() : null;
    if (cursor === null || more.kind === 'loading' || view.kind !== 'ok' || !ticket) return Promise.resolve();
    const mine = gen;
    const after = cursor;
    more = { kind: 'loading' };
    view = okView();
    notify();
    const ask = source.more ? source.more(ticket, after) : (ownRoute ??= httpReplaySource(base)).more!(ticket, after);
    return ask.then((list) => {
      if (mine !== gen) return;
      const fresh: ReplayEntry[] = [];
      for (const r of list) if (!records.has(replayKey(r))) { records.set(replayKey(r), r); fresh.push(r); }
      rows = [...rows, ...fresh.map(rowOf)];
      cursor = nextCursor(list);
      more = { kind: 'idle' };
      view = okView();
      notify();
    }, (e: unknown) => {
      if (mine !== gen) return;
      const [title, words] = FAILURE_WORDS[e instanceof ReplayListError ? e.kind : 'refused'];
      more = { kind: 'failed', title, words };
      view = okView();
      notify();
    });
  };
  const off = session.onChange(() => { void load(); });
  void load();

  /** CX-15: the viewer over the page, for the row `id` (its record as the list read it). */
  const watch = (id: string, onClose: () => void): ReplayWatch | null => {
    const entry = records.get(id);
    const doc = deps.doc ?? globalThis.document;
    if (!entry || !doc) return null;
    current?.close();
    // LUI-20: the layer and its handle are `mountReplayWatch`'s (below), which the public replay page opens too
    return mountReplayWatch(doc, {
      id, entry, fullStage: true, keyboard, notify,
      attach: (layer) => { (doc.querySelector('.cx-app') ?? doc.body).append(layer); },
      context: {
        base, ticket: () => session.ticket(), name: session.account()?.name ?? 'Replay',
        devDoors: replayDevDoors(win.location.search, dev),              // SA-9b: a production build never
      },
      ...(deps.stage ? { stage: deps.stage } : {}),
      ...(deps.frame ? { frame: deps.frame } : {}),
      discReading: () => deps.disc?.() === 'reading',
      opened: (h) => { current = h; },
      closed: (h) => { if (current === h) current = null; },
      onClose: (h) => { if (current === h) onClose(); },
    });
  };

  return {
    count: () => (view.kind === 'ok' ? view.entries.length : 0),
    refresh: load,
    view: () => view,
    more: loadMore,
    watch,
    watching: () => current,
    dispose(): void { off(); gen++; current?.close(); },
  };
}

/** LUI-20: the watch handle -- the console's `ReplayWatch`, its inner-layer Back (RVK-B) and the pad map's side (LUI-17). */
export type ReplayWatchHandle = ReplayWatch & { back(): boolean } & ReplayWatchPad & {
  /** LUI-20: the focus put on a control of the viewer's (the pad's ring with it, the walk standing there); outside it, nothing. */
  focusOn?(el: HTMLElement): void;
};

/** LUI-20: what `mountReplayWatch` opens the viewer with -- the launcher's Watch (`watch` above) or the public replay page. */
export interface ReplayWatchOptions {
  /** The handle's id: the list row's key, or the public page's replay. */
  id: string;
  entry: ReplayEntry;
  /** Puts the layer on the page, before the viewer mounts in it (the console's frame, or the public page's stage). */
  attach(layer: HTMLElement): void;
  /** LUI-16: the launcher's mark, under which the viewer fills its stage; the public page's layer keeps its own layout. */
  fullStage: boolean;
  /** CX-15 (CX.R6), RVK-B: whether a key reaches the viewer (`ReplaysDeps.keyboard`). */
  keyboard: boolean;
  /** The focus, the menu or a control's name changed: the caller's hints follow. */
  notify(): void;
  /** What the stage opens it with, but the pad gate's three (`padHeld`, `padShared`, `padMasked`), which the handle adds. */
  context: Omit<ReplayStageContext, 'padHeld' | 'padShared' | 'padMasked'>;
  stage?: ReplayStage;
  frame?: (run: () => void) => void;
  discReading(): boolean;
  /** Back asked by the viewer itself (its button, its Escape). */
  onClose(h: ReplayWatchHandle): void;
  /**
   * LUI-20: Escape past the handle's ladder (`back` answered nothing open); absent, `onClose`. The public replay page's
   * two-step leave (the coordinator's decision): the first stands on the viewer's Back control, the second leaves.
   */
  escape?(h: ReplayWatchHandle): void;
  /** LUI-20: any other keydown that reached the viewer's layer (the public page's two-step: an input between ends it). */
  keyed?(): void;
  /** The handle made, before the viewer mounts (a render the mount causes finds it). */
  opened?(h: ReplayWatchHandle): void;
  /** The handle closed. */
  closed?(h: ReplayWatchHandle): void;
  /** The public page's viewer options: Back's word, a link's start. */
  viewer?: Pick<ReplayViewerOptions, 'backLabel' | 'start'>;
}

/**
 * LUI-20 (the launcher submenus plan, row LUI-20; LATER 861; a browser adaptation): the replay viewer in its layer with
 * the console's watch handle -- moved here unchanged from `watch` (CX-15, LUI-15, LUI-16, LUI-17 and its mend), so that
 * the public replay page (`../render/replayPublic.ts`) opens the same layer and the same handle, and its pad reaches the
 * same map.
 */
export function mountReplayWatch(doc: Document, opt: ReplayWatchOptions): ReplayWatchHandle {
  // The layer: the console frame's own child over its stage (`../console.css`). RV2-04 (RV2.R4): the console's own --
  // no modern UI mark and no `.mur` root; the hooks `data-replays` and `data-mode` kept (RV2.R7) -- around the viewer's
  // host.
  const layer = doc.createElement('div');
  layer.setAttribute(VIEWER_LAYER, '');
  if (opt.fullStage) layer.setAttribute(VIEWER_FULL_STAGE, '');   // LUI-16: the launcher's layer fills its stage (LUI-20: not the public page's)
  layer.dataset['replays'] = '';
  layer.dataset['mode'] = 'viewer';
  layer.setAttribute('role', 'region');
  layer.setAttribute('aria-label', 'Replay viewer');
  const body = doc.createElement('div');
  body.className = 'cx-replay-host';
  layer.append(body);

  let viewer: ReplayViewer | null = null;
  /** The control the console's pad stands on (kept when the document's focus leaves the viewer: a legend's click). */
  let last: HTMLElement | null = null;
  /** LUI-10: drawn -- no `display: none` on it or a box around it (the Names control's other form): a focus there fails. */
  const drawn = (c: HTMLElement): boolean => {
    const view = doc.defaultView;
    for (let n: HTMLElement | null = c; view && n && n !== layer; n = n.parentElement) if (view.getComputedStyle(n).display === 'none') return false;
    return true;
  };
  // LUI-17 (RB.R9): the replay menu open, the walk is its items alone, and a control outside it is no stand
  const controls = (): HTMLElement[] => [...(menu.isOpen() ? menu.el : layer).querySelectorAll<HTMLElement>(WALKED)]
    .filter((c) => !c.matches(':disabled') && !c.closest('[hidden]') && drawn(c));
  const inMenu = (c: HTMLElement): boolean => !menu.isOpen() || menu.el.contains(c);
  const at = (): HTMLElement | null => {
    const a = doc.activeElement as HTMLElement | null;
    if (a && layer.contains(a) && a.matches(WALKED) && inMenu(a)) return a;
    return last && layer.contains(last) && !last.matches(':disabled') && inMenu(last) ? last : null;
  };
  const isRange = (c: HTMLElement): c is HTMLInputElement => c.tagName === 'INPUT' && (c as HTMLInputElement).type === 'range';
  const focus = (c: HTMLElement): void => {
    for (const o of layer.querySelectorAll(`.${PAD_RING}`)) o.classList.remove(PAD_RING);
    c.classList.add(PAD_RING);                               // RV2-04: the cx layer's pad ring (shared/ds, `../replay.css`)
    last = c;
    c.focus({ preventScroll: true });
  };
  const move = (delta: number): void => {
    const all = controls();
    if (!all.length) return;
    const i = all.indexOf(at() as HTMLElement);
    focus(all[i < 0 ? (delta > 0 ? 0 : all.length - 1) : (i + delta + all.length) % all.length]!);
  };
  /** The seek bar's step by its pad step (`data-pad-step`: the jump in ticks), as the page walker steps a range. */
  const step = (input: HTMLInputElement, delta: number): void => {
    const by = Number(input.dataset['padStep']);
    const lo = input.min === '' ? 0 : Number(input.min), hi = input.max === '' ? 100 : Number(input.max);
    if (by > 0) input.value = String(Math.min(hi, Math.max(lo, Number(input.value) + delta * by)));
    else if (delta > 0) input.stepUp(); else input.stepDown();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  /**
   * LUI-17 (RB.R9; `../../modern/replays/viewerKeys` `ReplayWatchPad`): the pad map's side of the handle. The viewer's box
   * (`[data-viewer]`) takes a transport act as an event (`TRANSPORT_ACT_EVENT`); the replay menu sits in this layer over
   * the viewer, opened by START held. `before`: the control the walk stood on when the menu opened, its focus again
   * when the menu closes.
   */
  const viewerBox = (): HTMLElement | null => layer.querySelector<HTMLElement>('[data-viewer]');
  const transportAct = (a: TransportAction): void => { viewerBox()?.dispatchEvent(new CustomEvent(TRANSPORT_ACT_EVENT, { detail: a })); };
  /** A recording open with its transport drawn: the pad map applies (not over a refusal, the lock or the opening). */
  const mapped = (): boolean => viewer !== null && layer.querySelector('[data-transport] [data-seek]') !== null;
  let before: HTMLElement | null = null;
  const menu = mountReplayMenu(doc, {
    root: viewerBox,
    act: transportAct,
    focus,
    closed: () => {
      const to = before && layer.contains(before) && !before.matches(':disabled') && !before.closest('[hidden]') ? before : null;
      before = null;
      if (to) focus(to);
      else if (menu.el.contains(doc.activeElement)) viewerBox()?.focus({ preventScroll: true });
      opt.notify();
    },
  });
  /**
   * LUI-17 mend, after LUI-16 8872231664 (a click on a shown hint is that button's press, the page kept in pad mode): the
   * press on the hint button takes the focus from the world before its click lands, so the world focus of that press is
   * kept (`hintFromWorld`) until the click has been handled -- the hint's press is then the pad's from the world (Back:
   * the way back to the controls). Read at the press's capture, before the focus moves; let go after the click.
   */
  let hintFromWorld = false;
  const onHintDown = (e: Event): void => {
    const t = e.target as Element | null;
    hintFromWorld = viewer !== null && !padHeld() && !!t?.closest?.('.cx-prompts [data-act]');
  };
  const onHintClick = (): void => { hintFromWorld = false; };
  doc.addEventListener('pointerdown', onHintDown, true);
  doc.addEventListener('click', onHintClick);
  /** LUI-17 mend: Circle with the world focused -- the focus to the control last walked, else the seek bar, else the box. */
  const backFromWorld = (): void => {
    const ok = (c: HTMLElement | null): c is HTMLElement => !!c && layer.contains(c) && !c.matches(':disabled') && !c.closest('[hidden]') && drawn(c);
    const seek = layer.querySelector<HTMLElement>('[data-seek] input[type="range"]');
    const to = ok(last) ? last : ok(seek) ? seek : null;
    if (to) focus(to);
    else viewerBox()?.focus({ preventScroll: true });
    opt.notify();
  };
  const toggleMenu = (): void => {
    if (menu.isOpen()) { menu.close(); return; }
    before = at();
    menu.open();
    opt.notify();
  };

  // The keyboard (CX.R6): RVK-B -- the viewer takes its keys in every build (its one table, `../../modern/replays/
  // viewerKeys`, prevents each key it uses), and a key the viewer took (the transport's, the cameras', Escape) is not the
  // console's menu keys' too (`stopTaken`). Only a caller that asks for no keys (`keyboard: false`) has the layer stop
  // them all: then the defaults of the keys that would press a control or move the range are prevented
  // (`RELEASE_PREVENTED`), on keydown and keyup (a button's Space clicks at its keyup), never with Ctrl, Meta or Alt
  // held; every other key (F5, Tab, a shortcut) keeps the browser's default. The pad is the poll's (`../input`), no key
  // event, so it is untouched.
  const stopAll = (e: Event): void => {
    // LUI-20 (C, the reviewers' fix-before-landing): Escape is Circle -- the handle's one ladder (`back`: the world back to
    // the controls, the replay menu, the keys list), then the caller's Back (`onClose`) -- whichever of the viewer's box,
    // the replay menu (mounted beside the box, where the box's own Escape never heard it) or the world has the focus. Here,
    // at the layer's capture, it comes before the box's own Escape, which stands down on the press already taken
    // (`../../modern/replays/view` `onViewerKey`), and `stopTaken` keeps it from the page's own keys: one press, one step.
    // On the launcher the console's Escape (`../input`, OT.R62, a document capture: Circle while the viewer is open) takes
    // it first and it never reaches here; on the public replay page this is its only reader. A repeat is taken, no step.
    const k = e as KeyboardEvent;
    if (opt.keyboard && e.type === 'keydown' && k.key === 'Escape' && !e.defaultPrevented && !k.ctrlKey && !k.metaKey && !k.altKey && !k.isComposing) {
      e.preventDefault();
      if (!k.repeat && !handle.back()) (opt.escape ?? opt.onClose)(handle);
      return;
    }
    if (e.type === 'keydown' && k.key !== 'Escape') opt.keyed?.();   // LUI-20: a key between ends the public page's stand on Back
    if (opt.keyboard) return;
    e.stopPropagation();
    if (!k.ctrlKey && !k.metaKey && !k.altKey && RELEASE_PREVENTED.has(k.key)) e.preventDefault();
  };
  const stopTaken = (e: Event): void => { if (e.defaultPrevented) e.stopPropagation(); };
  layer.addEventListener('keydown', stopAll, true);
  layer.addEventListener('keyup', stopAll, true);
  layer.addEventListener('keydown', stopTaken);
  // The legend follows the viewer's focus and the focused control's name (Play / Pause).
  layer.addEventListener('focusin', (e) => {
    hintFromWorld = false;                                   // LUI-17 mend: a hint press's world focus ends in the layer
    const t = e.target as HTMLElement | null;
    if (t && t.matches(WALKED)) last = t;
    opt.notify();
  });
  layer.addEventListener('pointerdown', () => { for (const o of layer.querySelectorAll(`.${PAD_RING}`)) o.classList.remove(PAD_RING); });
  const View = doc.defaultView;
  const names = View?.MutationObserver ? new View.MutationObserver((ms) => {
    const now = at();
    if (now && ms.some((m) => m.target === now)) opt.notify();
  }) : null;
  names?.observe(layer, { subtree: true, attributes: true, attributeFilter: ['aria-label'] });

  /*
   * LUI-22 (lane UI; a browser adaptation with no original): the pad enters the world by Cross on a camera button. The
   * walk visits buttons and inputs only (`WALKED`), so the world surface (`[data-surface]`) had no pad way in. The pad's
   * Cross (the console's, the keyboard's Enter and Space with it; never a mouse click or a tap, which are the button's own
   * click and never reach `press`) on a camera button that is not refused chooses that camera as before, then puts the
   * focus on the surface: the world bar is drawn and the world reads its pad (LUI-15, LUI-17). `last` stays that button,
   * so Circle hands the focus back to it (`backFromWorld`). A refused camera (`aria-disabled`: it says why), or a surface
   * not drawn (a coarse pointer's), keeps the focus where it is. `entering` masks the entering Cross for the world's first
   * read (`padMasked`), so the world never takes that press as its own.
   */
  let entering = false;
  const surfaceOf = (): HTMLElement | null => {
    const s = layer.querySelector<HTMLElement>('[data-surface]');
    return s && !s.hidden && !s.closest('[hidden]') && drawn(s) ? s : null;
  };
  const entersWorld = (c: HTMLElement): boolean => c.matches('button[data-camera]') && c.getAttribute('aria-disabled') !== 'true' && surfaceOf() !== null;
  const intoWorld = (): void => {
    const s = surfaceOf();
    if (!s) return;
    for (const o of layer.querySelectorAll(`.${PAD_RING}`)) o.classList.remove(PAD_RING);
    entering = true;
    s.focus({ preventScroll: true });
    opt.notify();
  };
  // RVK-B: with the optional inner-layer back (ruling B); LUI-17: with the pad map's side (`ReplayWatchPad`)
  const handle: ReplayWatchHandle = {
    id: opt.id,
    pad(a: ViewerPadAct): void {
      // LUI-17: nothing while the world itself holds the focus (LUI-15: it reads the whole pad then) or no recording is open
      if (!viewer || !padHeld() || !mapped()) return;
      if (a === 'menu') { toggleMenu(); return; }
      if (menu.isOpen()) return;                             // the menu open: the shoulders and START's tap wait
      transportAct(a);
    },
    menuOpen: () => menu.isOpen(),
    mapped,
    focusOn(el: HTMLElement): void { if (layer.contains(el)) focus(el); },   // LUI-20: the walk's own focus (its ring)
    // LUI-17 mend: the world itself focused (its surface or its frame: LUI-15 hands it the pad)
    worldFocused: () => viewer !== null && (!padHeld() || hintFromWorld),
    press(b: Button): void {
      // LUI-17 mend (the reviewers' fix-before-landing): the world focused, the D-pad, the left stick and Cross are the
      // world's alone -- the walk does not move and nothing is pressed
      if (!viewer || !padHeld()) return;
      const cur = at();
      if (b === 'cross') {
        if (cur && cur.tagName === 'BUTTON') {
          const enter = entersWorld(cur);                      // LUI-22: read before the click (a refused one says why)
          focus(cur);
          cur.click();
          if (enter) intoWorld();
        }
        return;
      }
      if ((b === 'left' || b === 'right') && cur && isRange(cur)) { step(cur, b === 'left' ? -1 : 1); return; }
      if (b === 'up' || b === 'left') move(-1);
      else if (b === 'down' || b === 'right') move(1);
    },
    focused() {
      const cur = viewer && padHeld() ? at() : null;           // LUI-17 mend: the world focused, no control stood on
      if (!cur) return null;
      if (isRange(cur)) return { kind: 'seek', label: `${MU_REPLAY_JUMP_SECONDS_ADAPTATION} seconds` };   // the transport's hint
      // LUI-22: on a camera button that can be entered, Cross says so -- `Enter` and the strip's own word for it
      if (entersWorld(cur)) return { kind: 'control', label: `Enter ${cur.querySelector('.cx-label')?.textContent?.trim() || cur.getAttribute('aria-label') || ''}` };
      return { kind: 'control', label: cur.getAttribute('aria-label') ?? cur.textContent?.trim() ?? '' };
    },
    lock(): void { viewer?.lock(); },
    // RVK-B (the controller's ruling B): the console's Circle (its Escape too) asks this first -- the viewer's open keys
    // list takes the press and closes; nothing open, false, and the console closes the viewer as before
    // LUI-17: the replay menu first (its Circle closes it, the viewer kept), then the viewer's own inner layer
    // LUI-17 mend (the coordinator's ladder): Circle is always the way out -- the world focused, it hands the focus back
    // to the viewer's controls (the control last walked, else the seek bar) and the world never reads it (`padMasked`)
    back: (): boolean => {
      if (viewer && (!padHeld() || hintFromWorld)) { hintFromWorld = false; backFromWorld(); return true; }
      if (menu.isOpen()) { menu.close(); return true; }
      return viewer?.back() ?? false;
    },
    locked: () => viewer?.locked() ?? false,
    close(): void {
      names?.disconnect();
      before = null;
      if (menu.isOpen()) menu.close();                       // LUI-17: no menu past the viewer
      doc.removeEventListener('pointerdown', onHintDown, true);   // LUI-17 mend
      doc.removeEventListener('click', onHintClick);
      viewer?.dispose();
      viewer = null;
      layer.remove();
      opt.closed?.(handle);                                   // LUI-20: the caller's own record of it
    },
  };
  /**
   * LUI-15 (RB-21; a browser adaptation): the console walks the viewer with the pad (`../grammar` `S.overlay ===
   * 'viewer'`), so it holds the pad -- the framed world reads it at rest (`ReplayStageContext.padHeld`) -- unless the
   * focus is on the world itself: its surface over the frame (`[data-surface]`) or the frame, in this layer.
   */
  const padHeld = (): boolean => {
    const a = doc.activeElement;
    return !(a && layer.contains(a) && (a.matches('[data-surface]') || a.tagName === 'IFRAME'));
  };
  opt.opened?.(handle);                                      // LUI-20: before the mount, so a render it causes finds it
  layer.append(menu.el);                                     // LUI-17: the replay menu, over the viewer in its layer
  opt.attach(layer);                                         // LUI-20: the launcher's frame, or the public page's stage
  viewer = mountReplayViewer(body, opt.entry, {
    ...(opt.stage ? { stage: opt.stage } : {}),
    ...(opt.frame ? { frame: opt.frame } : {}),
    context: {
      ...opt.context,                                                  // LUI-20: the caller's base, ticket, name, doors
      padHeld,                                                         // LUI-15: the world reads no pad the console walks with
      // LUI-17 (RB.R9): held, the world still reads the buttons the pad map leaves to it -- none while the menu is open
      padShared: () => (menu.isOpen() ? null : VIEWER_PAD_WORLD),
      // LUI-17 mend: Circle, the way out, never the world's. LUI-22: the world's first read after the pad's Cross entered it
      // masks that Cross too, so the gate keeps it up until it is let go (`./worldSteer` `replayPadGate`'s kept buttons): the
      // press that entered is never the world's own Cross (FREE's toggle)
      padMasked: () => { if (!entering) return VIEWER_PAD_MASKED; entering = false; return [...VIEWER_PAD_MASKED, PAD_CROSS]; },
    },
    discReading: () => opt.discReading(),
    keys: opt.keyboard,                                      // the RV-12 review: no key named where none reaches it; RVK-B: true
    onClose: () => { opt.onClose(handle); },
    ...opt.viewer,                                           // LUI-20: the public page's Back word and link start
  });
  return handle;
}
