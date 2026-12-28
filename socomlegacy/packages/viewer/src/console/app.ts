import { BACKDROP_URL } from './backdrop';
import { liftFirstLoadVeil } from '../firstLoadVeil';
import { installStreamerHotkey, onStreamerChange } from '../streamerMode';
import { mountDonations, type DonationsFeature } from './donations';
import './donations.css';
import './signIn.css';
import './linkedStyles';
import { openMobileLayoutEditor, type MobileLayoutEditor } from '../mobileLayoutEditor';
import { UNSAVED_EDIT_MARK } from '../pwa/matchSignals';
import { fit, NARROW_PX } from './fit';
import { githubOnRow } from './communityLinks';
import { ConsoleController, type Host } from './grammar';
import { attachInput, type InputFrame } from './input';
import { notePressScrolled, pageRows, refitInView, renderFrame } from './render/frame';
import { scrollServerCard } from './render/server';
import { fitDropup, fitHomeList, keepRailCentred, retireRail } from './render/home';
import { anchorSourceMenu, fitLegend } from './render/legend';
import { attachMapStillFallback } from './render/replays';
import { launcherNav, loadoutHistoryBlocked, type LauncherNav } from './history';
import { createState, startReady, type Adapters, type ConsoleMode, type ConsolePageReads } from './state';

/**
 * The console launcher page, put together (the S2U Briefing design system's prototype's boot: `fit()`, `render()`,
 * the listeners, the pad poll) over a set of adapters. A browser adaptation with no original (the project's own
 * launcher page, OT.R28): it changes nothing of the launched game.
 */
export interface ConsolePage {
  ctl: ConsoleController;
  /** Draws the page from the state. */
  render(): void;
  dispose(): void;
}

export interface ConsoleOptions {
  /** Attach the keyboard map: `import.meta.env.DEV` (OT.R29). */
  keymap: boolean;
  /**
   * OVERLAY-CONSOLE (CX.R13, OT.R60): `page` (absent), the launcher as the base path's page; `overlay`, the console as the
   * overlay over a game page (`../modern/overlay`): START, the launch target and the launch screen hidden, the disc and
   * the session locked as `page` says, Circle at the top `close`.
   */
  mode?: ConsoleMode;
  /** OVERLAY-CONSOLE: what the page under the overlay holds, read at each draw (overlay mode only). */
  page?: ConsolePageReads;
  /** OVERLAY-CONSOLE: Circle at the top of the overlay's console asks this to close it. */
  close?: () => void;
  /**
   * OVERLAY-CONSOLE: the pad poll's frame scheduler (absent: the window's `requestAnimationFrame`) -- the overlay runs
   * the console's pad on its toggle's frame, while open and only then.
   */
  frame?: InputFrame;
  /** WM.R7: the controls held at the first frame that reads a pad are no press until let go (`./input` `settle`); the overlay's. */
  settle?: boolean;
}

export function bootConsole(doc: Document, win: Window, adapters: Adapters, opts: ConsoleOptions): ConsolePage {
  const mode = opts.mode ?? 'page';
  const S = createState(adapters, mode, opts.page ?? null);
  const refit = () => { fit(doc, win, adapters.options.value('uiscale')); };
  // LATER 291 (#473's review, F3): a resize across the phone rule (`./fit` NARROW_PX) re-draws, so the pad stop that
  // depends on it -- the Discord link: the header's above the rule, Home's row at and below it -- follows the control
  // that is shown (a phone turned on its side), not only the next press. A browser adaptation (OT.R28).
  let narrowSide = win.innerWidth <= NARROW_PX;
  // The GitHub link beside it (the owner, 2026-11-12) the same across `./communityLinks` GITHUB_ROW_PX: Home's row up to it,
  // the header's icon above it.
  let githubSide = githubOnRow(win, win.innerWidth <= NARROW_PX);
  // LUI-2 (the real render at f31f580234: 1920 to 1280 with no press left the long Settings column at its old height, its
  // foot under the legend): any resize re-fits the long page list and the theme list's room, once a frame.
  let refitQueued = false;
  const refitLists = (): void => {
    if (refitQueued) return;
    refitQueued = true;
    const next = win.requestAnimationFrame ? (f: () => void) => { win.requestAnimationFrame(() => f()); } : (f: () => void) => { win.setTimeout(f, 16); };
    // LATER 2350 (1): after the fit, the pad's focused row and the open theme list's option are brought back into view by
    // the draw's own steps (`./render/frame` refitInView; `fitDropup`'s refit), with no press. The one place every
    // re-fit runs: a resize, the fonts' load, a stage size change (below); a new fitter joins it here.
    next(() => {
      refitQueued = false;
      if (frozen || stopped) return;
      fitHomeList(doc);
      fitDropup(doc, doc.documentElement.dataset['input'] === 'pad');
      fitLegend(doc);                                                // HINT-BAR-FIT: the bar's room anew
      refitInView(doc);
    });
  };
  // LATER 2350 (2) (the Settings rail, OT.R232): a re-fit when the fonts finish loading -- a late web font re-lays the
  // header, the rail and the legend with no resize -- where the document has a font set (`document.fonts`, absent in an
  // old engine or a test DOM).
  const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
  const onFonts = (): void => { refitLists(); };
  if (fonts) {
    void fonts.ready?.then(onFonts, () => undefined);
    fonts.addEventListener?.('loadingdone', onFonts);
  }
  // LATER 2350 (2): and when the stage's box changes size with no window resize (the header or the legend grown or shrunk:
  // a wrapped hint, a late font), by a ResizeObserver on `#stage`, where the engine has one. It cannot loop: the stage is
  // the middle row of the page's fixed grid (`.cx-app`: position fixed, inset 0, rows auto / minmax(0, 1fr) / auto,
  // shared/ds components.css), so its size is the window's less the header and the legend, never its content's -- what a
  // re-fit writes (the list's `data-long`, `--cx-list-room`, `--cx-dropup-max`, a list's scrollTop) lies inside it and
  // cannot change it; a notice of a size already seen runs nothing; and the re-fits are folded to one a frame.
  // HINT-BAR-FIT in it: `fitLegend` (also run after each draw) writes only `hidden` on the legend's prompts, from a pure
  // measure of the bar's room and their widths, so the draw's call and the re-fit's reach the same answer and never
  // fight; a hidden prompt that changes the legend's height (and so the stage's) brings one more re-fit at most, which
  // measures the same and writes the same. The legend is its own grid row, outside `#stage`: a change of its width
  // alone (the START label, the disc chip) comes with a draw, whose own `fitLegend` covers it.
  type Observer = { observe(el: Element): void; disconnect(): void };
  type ObserverCtor = new (cb: (entries: readonly { target: Element; contentRect: { width: number; height: number } }[]) => void) => Observer;
  const RO = (win as unknown as { ResizeObserver?: ObserverCtor }).ResizeObserver
    ?? (globalThis as unknown as { ResizeObserver?: ObserverCtor }).ResizeObserver;
  const stageSeen = new WeakMap<Element, string>();
  let stageWatch: Observer | null = null;
  const stageEl = doc.getElementById('stage');
  if (typeof RO === 'function' && stageEl) {
    stageWatch = new RO((entries) => {
      let changed = false;
      for (const e of entries) {
        const at = `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`;
        if (stageSeen.get(e.target) === at) continue;
        stageSeen.set(e.target, at);
        changed = true;
      }
      if (changed) refitLists();
    });
    stageWatch.observe(stageEl);
  }
  const onResize = () => {
    refit();
    refitLists();
    const side = win.innerWidth <= NARROW_PX;
    const gh = githubOnRow(win, side);
    if (gh !== githubSide) { githubSide = gh; if (side === narrowSide) { ctl?.render(); return; } }
    // LR-40 (2; the close run's F2): inside the phone rule a resize (a rotation, a window) draws nothing, so the rail's
    // current category is brought back to its centre here, at once (`keepRailCentred`: a new size is never smooth).
    if (side === narrowSide) { if (side && !frozen) keepRailCentred(doc); return; }
    narrowSide = side;
    ctl?.render();
  };
  let ctl: ConsoleController | null = null;
  // Frozen while the hand-over makes the game page: an adapter's change (the disc store's `in-game`) draws nothing over it.
  let frozen = false;
  let editor: MobileLayoutEditor | null = null;
  let stopped = false;
  let donations: DonationsFeature | null = null;
  // INVITE-START (FI.R8, `./adapters/invite`): an invite address's auto-START is checked after each draw.
  let invite: { check(): void; detach(): void } | null = null;
  // CX.R18: the loadout editor's unsaved change marks `<html>`, so the installed app's update shows its notice instead of reloading.
  const markUnsaved = (on: boolean): void => { doc.documentElement.toggleAttribute(UNSAVED_EDIT_MARK, on); };
  const draw = () => {
    if (!ctl || frozen) return;
    renderFrame(doc, ctl.S, ctl.A);
    donations?.render();
    anchorSourceMenu(doc);                                           // LR-27: one anchor for the disc menu, whichever way it opened
    fitLegend(doc);                                                  // HINT-BAR-FIT: a hint whole or not drawn, in the room the bar has
    const ed = ctl.S.screen === 'loadout' ? ctl.A.loadouts?.editor() : undefined;
    markUnsaved((ed?.kind === 'ok' && ed.dirty) || ctl.S.overlay === 'field');   // the joint review's F2: an open field too
    invite?.check();
  };
  /** CX-54: how long a press's mark stays on the root (ms): the focused row's scale, then back. A browser adaptation. */
  const PRESS_MARK_MS = 140;
  let pressMark: ReturnType<typeof setTimeout> | undefined;
  let pressPhase = false;
  const host: Host = {
    editMobileLayout: () => {
      if (editor || stopped) return;
      detach?.(); detach = null;
      frozen = true;
      markUnsaved(true);                                             // CX.R18 (the joint review's F2): an editor open
      editor = openMobileLayoutEditor(doc, () => {
        editor = null;
        markUnsaved(false);
        if (stopped) return;
        frozen = false;
        detach ??= attachInput(doc, win, c, { ...opts, settle: true });   // B61 F3: the editor's Circle held is no press of ours
        refit(); c.render();
      });
    },
    render: draw,
    announce: (t) => { const live = doc.getElementById('live'); if (live) live.textContent = t; },
    // CX-54: the press mark the focused row's scale reads (`data-press`), for one short beat.
    pressed: (b) => {
      const root = doc.documentElement;
      root.dataset['press'] = b;
      pressPhase = !pressPhase;
      root.dataset['pressPhase'] = pressPhase ? 'a' : 'b';
      clearTimeout(pressMark);
      pressMark = setTimeout(() => { delete root.dataset['press']; delete root.dataset['pressPhase']; }, PRESS_MARK_MS);
    },
    fit: refit,
    page: () => pageRows(doc),                                       // CX-12: L2 / R2's page, the list's pane in rows
    scrollDialog: (direction) => {
      const dialog = doc.querySelector<HTMLElement>('#overlay .cx-dialog');
      if (!dialog) return;
      const step = Math.max(1, Math.floor(dialog.clientHeight * 0.75));
      dialog.scrollTop = Math.max(0, Math.min(dialog.scrollHeight - dialog.clientHeight, dialog.scrollTop + direction * step));
    },
    // LUI-6: a long announcement, read by pad. LATER 2350's close finding: every press the card takes is its reading and is
    // noted for the draw that follows (`./render/frame` notePressScrolled), so the press rule forces no keep after it --
    // a step that scrolled, and one at the end that moved nothing (the 844x390 render: that one's keep put the readout's
    // top back at the body's, the body 1 px off its end, and the next Down had room again: 105, 104, 105). A press that
    // ends the reading moves the focus (Up at both tops), and focus arriving keeps the new row in view as before.
    scrollCard: (direction) => { const moved = scrollServerCard(doc, direction); notePressScrolled(doc); return moved; },
    ...(opts.close ? { close: opts.close } : {}),
  };
  ctl = new ConsoleController(S, adapters, host);
  const c = ctl;
  invite = adapters.invite?.attach({ S: c.S, ready: () => startReady(c.S, adapters), start: () => { c.start(); } }) ?? null;
  // OVERLAY-CONSOLE, OT.R60 (d): over a game the console draws no backdrop of its own -- the live game behind the overlay's
  // frame is its background (blurred there, `../modern/overlay/overlay.css`) -- and its ground is transparent
  // (`./console.css`, under `data-console-mode="overlay"`). As the launcher its own backdrop stays.
  const backdrop = doc.getElementById('backdrop');
  const img = doc.querySelector<HTMLImageElement>('#backdrop img');
  if (mode === 'overlay') {
    if (backdrop) backdrop.hidden = true;
    doc.documentElement.dataset['consoleMode'] = 'overlay';
  } else if (img && !img.getAttribute('src')) img.src = BACKDROP_URL;
  let detach: (() => void) | null = attachInput(doc, win, c, opts);
  if (mode !== 'overlay') donations = mountDonations(doc, win, { onDialogChange: (open) => {
    if (open) { detach?.(); detach = null; frozen = true; }
    else if (!stopped) { frozen = false; detach ??= attachInput(doc, win, c, { ...opts, settle: true }); c.render(); }
  } });
  win.addEventListener('resize', onResize);
  const unsubscribe = adapters.onChange?.(() => { c.render(); });
  // STREAMER-P1 (OT.R152, a browser adaptation): Ctrl+Shift+S while the launcher has the window, said by its own toast,
  // and the header's tag and own name redrawn on any change of the mode (the Options row, the hotkey, another page's).
  const streamerToast = (words: string, ms: number): void => { c.toast(words, ms); c.render(); };
  let streamerKey: (() => void) | null = installStreamerHotkey(win, streamerToast);
  const streamerOff = onStreamerChange(() => { if (!stopped && !frozen) c.render(); });
  // REPLAY-STILLS (a browser adaptation): a replay drawer's map still that fails to load is drawn as the text from then on.
  const stillsOff = attachMapStillFallback(doc, () => { if (!stopped && !frozen) c.render(); });
  // Back can also leave the document entirely. Never freeze a pending authorization in the page cache.
  function onPageHide(): void {
    if (c.S.overlay === 'linked') c.A.linked?.dismiss();
  }
  /** LATER 2057 (d): a page restored from the back-forward cache (`persisted`) tries its quick sign-in again. */
  function onPageShow(e: PageTransitionEvent): void {
    if (!e.persisted || stopped) return;
    if (c.S.overlay === 'linked') c.render();
    // Codex's FAIL: after any attempt still under way has ended (`restored` waits for it), never skipped
    void Promise.resolve(c.A.session.restored?.()).then(() => { if (!stopped) c.quickSignIn(); }, () => undefined);
  }
  const stop = (): void => {
    stopped = true;
    donations?.dispose(); donations = null;
    editor?.dispose(); editor = null;
    invite?.detach();
    detach?.();
    detach = null;
    win.removeEventListener('resize', onResize);
    fonts?.removeEventListener?.('loadingdone', onFonts);           // LATER 2350 (2): the re-fit's triggers end with the page
    stageWatch?.disconnect(); stageWatch = null;
    win.removeEventListener('pagehide', onPageHide);
    win.removeEventListener('pageshow', onPageShow);
    unsubscribe?.();
    streamerKey?.(); streamerKey = null;
    streamerOff();
    stillsOff();
    c.dispose();
    retireRail(doc);                                                  // LR-45's fold: the rail's release held by the document no longer
    markUnsaved(false);
    if (mode === 'overlay') delete doc.documentElement.dataset['consoleMode'];   // OT.R60 (d): this boot's mark only
  };
  // The hand-over (slice 3): no key, pointer or pad of the launcher's while the front end mounts; the launcher's
  // markup removed once it has the window (as `../pageEntry` removes the page's), its adapters' polls ended; the
  // ground under the front end's 640 x 448 frame is the game page's `ps2-look` (`./adapters/launch` `gamePage`).
  // Suspended, the page answers no resize either: `fit` would write its root font-size onto the game page.
  let nav: LauncherNav | null = null;
  host.suspend = () => { donations?.setActive(false); streamerKey?.(); streamerKey = null; detach?.(); detach = null; frozen = true; win.removeEventListener('resize', onResize); };
  host.resume = () => { frozen = false; donations?.setActive(true); streamerKey ??= installStreamerHotkey(win, streamerToast); nav?.release(); detach ??= attachInput(doc, win, c, opts); win.addEventListener('resize', onResize); refit(); c.render(); };
  host.takeDown = () => {
    stop();
    adapters.dispose?.();
    for (const sel of ['.cx-app', '#backdrop', '#overlay', '#toast', '#live']) doc.querySelector(sel)?.remove();
  };
  // CX-33..36: page mode owns the window's history. Overlay mode is an iframe and must not push (CX.R16).
  if (mode !== 'overlay') {
    const base = import.meta.env.BASE_URL ?? '/';
    nav = launcherNav(win, base, {
      apply: (snap) => c.applySnap(snap),
      drawn: () => { nav?.sync(c.S, c.A); },
      block: (dest) => loadoutHistoryBlocked(c.S, dest, c.A),
      blocked: () => {
        if (c.S.overlay === 'linked') c.A.linked?.dismiss();
        c.S.overlay = 'confirm';
        c.S.confirmKind = 'loadout-leave';
        c.S.confirmRow = 0;
        c.render();
      },
    });
    nav.adopt(c.S, c.A);
    c.useNav(nav);
  }
  refit();
  c.render();
  if (mode !== 'overlay') liftFirstLoadVeil(doc, refitLists);        // LATER 3151: the page's first load, over with this drawing and its fonts
  c.quickSignIn();                                                   // PERSONA-PERSIST (a) (OT.R61): the launcher's load only
  // LATER 2057 (d) (R603 (4)): the browser's Back restoring this page from its back-forward cache is a load the boot above
  // never sees, and the session was closed at `pagehide`: the remembered persona is tried again, as a load would.
  win.addEventListener('pagehide', onPageHide);
  win.addEventListener('pageshow', onPageShow);
  return {
    ctl: c,
    render: () => { c.render(); },
    dispose: stop,
  };
}
