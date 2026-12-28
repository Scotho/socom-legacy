import type { ReplayStartScreen } from '../../replay/startScreen';
import type { ReplayCaptureFactory } from './clipExport';
import type { NetClient, NetOptions, NetWalk } from '../../net/client';
import type { ReplayPageHooks } from '../../replay/mount';
import type { SpectatorKey, SpectatorMode } from '../../spectatorView';
import type { HandedDiscRequest } from '../../discSource';

/**
 * The replay viewer's world, the test room's side of the seam (MU-11 of `docs/plans/2026-10-09-modern-ui-parallel.md`;
 * MU.R9). A browser adaptation (MU.R1, REPLAY_ADAPTATION): SOCOM II plays no recording back; nothing here is a game
 * value, and nothing here changes one.
 *
 * The match's world is drawn by the game page -- `../../main.ts`, the test room, built around one map and one canvas --
 * and the modern shell lives on the setup page, a different page that never imports it (`../../pageEntry`). So the
 * viewer (`./worldStage`) opens the test room in a frame of the shell's page, on the recording's map, and hangs this
 * **host** on the frame element under `REPLAY_WORLD_KEY` (a registered symbol: one key across the two pages' realms).
 * The test room reads it once (`replayWorldHost`): only when its address asks (`REPLAY_WORLD_PARAM`, `replayview`) and
 * its frame element carries a well-formed host -- `window.frameElement` is null on a top page and under a parent of
 * another origin, so only a same-origin page that framed it can hand it one. Then `main.ts` builds the watcher's
 * `NetPage` the replay mode builds (PT-18), its client the host's (`replayWorldDeps`), and hands the host the page's
 * spectator view (`attached`).
 *
 * What crosses, all in memory and nothing in the address or in storage: the client factory (the existing
 * `ReplayClient`, made in the shell's page on the segment that page fetched -- the session's ticket never leaves it),
 * the disc the setup page opened (its request, `disc`: an image or, DA-4, a folder), and back the spectator view, or the page's failure in its own
 * words (`failed`), and (RV2-03) the word that its loading screen has gone (`ready`). Framed, the test room keeps to
 * itself (MU-11 review): no reCOM play, no map remembered in storage,
 * no players poller of its own (`main.ts`). Without the host, the test room is exactly as it was, its developer's
 * replay mode (`?devmode&replay=`, `../../replay/mount`) included. None of it is a development build's: `/testroom` and
 * its `replay` capability are the release build's too (`TESTROOM_CAPABILITIES`).
 */

/** The address's parameter that asks for the world (`testroom?replayview&map=<stem>`). */
export const REPLAY_WORLD_PARAM = 'replayview';

/**
 * REPLAY-TIME-OF-DAY (a browser adaptation, the page only): whether the test room's variant switch
 * (`../../variants/testroomSwitch`, DAY-FIX2 F3: offline only) counts the page as one that will join a real room. The
 * page's own `online` (its Online choice's server) everywhere -- but never framed as the replay's world (`replayWorld`):
 * its client is the recording (`../../main` `connectNet`'s replay branch), never a room, and the address's `variant` is
 * the recording's own (`./worldStage` `worldAddress`), so a Day game's replay is drawn by day whatever the visitor's
 * Online choice. Asked by the test room at its four variant gates (the loading screen, the profile wait, the online
 * block, the switch).
 */
export function variantSwitchOnline(online: boolean, replayWorld: boolean): boolean {
  return online && !replayWorld;
}

/** The frame element's key for the host: `Symbol.for`, so the shell's page and the test room's realm share it. */
export const REPLAY_WORLD_KEY: unique symbol = Symbol.for('s2u.replay-world') as never;

/** What the shell's page reads of the test room's spectator view (`../../spectatorView` `SpectatorView`). */
export interface ReplayWorldSpectator {
  readonly mode: SpectatorMode;
  readonly remembered: SpectatorMode;
  /** The view's own keys (its original's controls, on release): the camera's buttons press them. */
  key(e: SpectatorKey): boolean;
  /**
   * PV-8 (the player's-view lane; a browser adaptation, no original): `SpectatorView`'s own PV-6a members, so the page's
   * view handed through `attached` (main.ts's `{ spectator: net.spectator }`) carries them unchanged -- the player's view
   * chosen; drawn this frame; choose it or leave it (it holds only while a body is followed). Optional on the seam: a
   * spectator without them (a test's) is still one, and the strip's fourth camera then never lands.
   */
  readonly pov?: boolean;
  readonly povShown?: boolean;
  setPov?(on: boolean): void;
  /** RVK-A (LATER 966): the followed player, or null (`SpectatorView.target`); read in follow only. Absent: none known. */
  readonly target?: number | null;
  /**
   * RVK-A (LATER 966, V21.R7; a browser adaptation): the roster's name -- the view follows body `id` as its cycle would
   * land there (`SpectatorView.followBody`). Optional: a host without it follows no name.
   */
  followBody?(id: number): boolean;
}

/** What the test room hands back once its page is built. */
export interface ReplayWorldPage { startMenu?: ReplayStartScreen | null; spectator: ReplayWorldSpectator; capture?: ReplayCaptureFactory }

/** The host the viewer hangs on the frame element. */
export interface ReplayWorldHost {
  /** The recorded package, even after its lobby rotation is retired. The page verifies it before attaching. */
  readonly crossroadsXmasRevision?: string;
  /**
   * The disc the setup page opened (memory only), as its request -- an image, or a folder (DA-4), or (LATER 322) the copy
   * kept in this browser the launcher started from (`{ kind: 'stored' }`) -- or null: the test room's own disc page asks
   * for one.
   */
  disc(): HandedDiscRequest | null;
  /**
   * `NetPageDeps.client`: the recording's client for the page's watcher (PT-18's factory, `../../netPage`). `page`
   * (RV-7c-2, additive): the test room's own hooks -- its thrower's records and its hull (`../../replay/mount`
   * `ReplayPageHooks`) -- for the client's seek fold, functions of the frame's realm read at each fold; absent, the fold's
   * baked throwables and no smoke folded, as before.
   */
  client(opts: NetOptions, walk: NetWalk, page?: ReplayPageHooks): NetClient;
  /** The page is built: its spectator view, for the viewer's camera buttons. */
  attached(page: ReplayWorldPage): void;
  /** The page could not build its room (its disc refused, a decode failed, no renderer): the sentence it says. */
  failed(reason: string): void;
  /**
   * RV2-03 (RV2.R2; optional, additive): the page's loading screen has gone -- its loading hold released, or failed and the
   * map shown as it is (`main.ts`, `loadingJoin`'s `released || failed`) -- told at each such hide. The viewer's recording
   * stands held until it (`./worldStage`). A host without it is still a host: nothing is told.
   */
  ready?(): void;
  /**
   * RVK-B (LATER 966, V21.R7; optional, additive; a browser adaptation): the viewer's keyboard-and-mouse steer lane
   * (`replaySteerLane`), written by the viewer in this page and read by the test room once a frame where its pad input is
   * built (`./worldSteer` `readReplaySteer`, `../../main.ts`'s replay world only). Absent: the frame reads nothing.
   */
  steer?: ReplaySteerLane;
  /**
   * E17 (B-83; optional, additive; a browser adaptation): the replay's named match as central's public entry names it --
   * its region and lobby name, each null where the entry carries none -- for the test room's GAME DETAILS
   * (`../../scoreboard` `servedRoomDetails`). Absent: the room's stand-ins, as before.
   */
  details?(): { region: string | null; lobbyName: string | null };
  /**
   * The private build's replay extra's state (optional, additive; a browser adaptation, `./extra` `ReplayExtraState.id`),
   * read by the test room once a frame -- a state naming sides, the extra's tags for them in place of the teammates'
   * (`./extra` `extraSides`). Absent (the public edition has no extra): none.
   */
  extra?(): string;
  /**
   * REPLAY-STATS (optional, additive; a browser adaptation, `./statsSwitch`): whether the test room draws its spectator
   * panel -- the watched player's kills, deaths, headshots and score, and the name bar over them -- as the viewer's Stats
   * switch stands, read by the test room once a frame (`../../main.ts`, the replay world only). Absent: drawn, as before.
   */
  stats?(): boolean;
  /**
   * LUI-15 (RB-21; optional, additive; a browser adaptation): the viewer's page holds the pad now -- the console walks the
   * viewer's controls with the same pad the test room polls -- so the test room reads it at rest (`./worldSteer`
   * `replayPadGate`, `../../main.ts`'s replay world only), asked once a frame. Absent: the frame reads its pad as before.
   */
  padHeld?(): boolean;
  /** BXR-2: the parent viewer's keyboard hold, alongside the controller SELECT the world already reads. */
  scoreboard?(): boolean;
  /**
   * LUI-17 (RB.R9; optional, additive; a browser adaptation): while the page holds the pad (`padHeld`), what of it the
   * world still reads -- the standard mapping's button indices and stick axes the page's pad map never reads itself
   * (`./worldSteer` `replayPadGate`); null shares nothing (the replay menu open). Absent: nothing shared, as LUI-15 left it.
   */
  padShared?(): ReplayPadShare | null;
  /**
   * LUI-17 mend (the coordinator's Circle ladder; optional, additive; a browser adaptation): the button indices the world
   * never reads, held by the page or not -- Circle, the page's way out of the world and of the viewer. A masked button
   * held when the world takes the pad back stays up until it is let go. Absent: none masked.
   */
  padMasked?(): readonly number[];
}

/** LUI-17: the buttons (standard mapping indices) and the stick axes a held pad still hands the world. */
export interface ReplayPadShare { readonly buttons: readonly number[]; readonly axes: readonly number[] }

/**
 * RVK-B (LATER 966, V21.R7; the owner, 2026-11-12: "The replay mode should be fully navigable with keyboard and mouse.
 * Every view."; a browser adaptation with no original -- the game plays no recording back): what the viewer holds on the
 * world's camera from the keyboard, as a pad's lanes are held -- the left stick (`moveX` right, `moveY` forward / up),
 * the lift (1 up, -1 down), the stick boost, and the right stick's rates (`lookX` right, `lookY` up), each in the pad's
 * own unit range. The frame merges them into its pad input (`./worldSteer`), so FREE flies through the pad's own path and
 * SCENIC turns and zooms through the spectator's own sticks.
 */
export interface ReplaySteerHeld { moveX: number; moveY: number; lift: number; boost: boolean; lookX: number; lookY: number }

/** RVK-B: nothing held -- the frame's input untouched (`./worldSteer` `steerInput`). */
export const REPLAY_STEER_IDLE: Readonly<ReplaySteerHeld> = Object.freeze({ moveX: 0, moveY: 0, lift: 0, boost: false, lookX: 0, lookY: 0 });

/** RVK-B: one frame's read of the lane -- what is held, and the drag's pixels and the wheel's notches since the last read. */
export interface ReplaySteerFrame extends ReplaySteerHeld {
  /** The mouse's drag on the world since the last read, in CSS pixels (right, down positive). */
  lookDx: number;
  lookDy: number;
  /** The wheel's notches on the world since the last read: positive away from the user (faster in FREE, in in SCENIC). */
  notches: number;
}

/** RVK-B: the lane the viewer writes (`set`, `look`, `notch`, `zero`) and the frame reads once a frame (`take`). */
export interface ReplaySteerLane {
  /** What the keyboard holds now (the whole of it: a field not given is not held). */
  set(held: ReplaySteerHeld): void;
  /** A drag's movement, added up until the frame's next read. */
  look(dx: number, dy: number): void;
  /** Wheel notches, added up until the frame's next read. */
  notch(n: number): void;
  /** Everything let go: nothing held, the drag and the wheel not yet read dropped. */
  zero(): void;
  /** The frame's read: what is held, and the deltas since the last read (spent by it). */
  take(): ReplaySteerFrame;
}

/** RVK-B: a fresh lane, idle. Plain numbers only, so the frame of the other realm reads them as they are. */
export function replaySteerLane(): ReplaySteerLane {
  let held: ReplaySteerHeld = { ...REPLAY_STEER_IDLE };
  let lookDx = 0, lookDy = 0, notches = 0;
  const finite = (n: number): number => (Number.isFinite(n) ? n : 0);
  return {
    set(h) {
      held = { moveX: finite(h.moveX), moveY: finite(h.moveY), lift: finite(h.lift), boost: h.boost === true, lookX: finite(h.lookX), lookY: finite(h.lookY) };
    },
    look(dx, dy) { lookDx += finite(dx); lookDy += finite(dy); },
    notch(n) { notches += finite(n); },
    zero() { held = { ...REPLAY_STEER_IDLE }; lookDx = 0; lookDy = 0; notches = 0; },
    take() {
      const out: ReplaySteerFrame = { ...held, lookDx, lookDy, notches };
      lookDx = 0; lookDy = 0; notches = 0;
      return out;
    },
  };
}

/** Hangs `host` on the frame element (the viewer's side). */
export function installReplayWorld(frame: HTMLIFrameElement, host: ReplayWorldHost): void {
  (frame as unknown as Record<symbol, ReplayWorldHost>)[REPLAY_WORLD_KEY] = host;
}

/** Takes the host off the frame element (the viewer's dispose). */
export function uninstallReplayWorld(frame: HTMLIFrameElement): void {
  delete (frame as unknown as Record<symbol, unknown>)[REPLAY_WORLD_KEY];
}

/** The test room's host: asked by the address and carried by a same-origin frame element, else null. Never throws. */
export function replayWorldHost(win: { frameElement: Element | null } | undefined, search: string): ReplayWorldHost | null {
  try {
    if (!new URLSearchParams(search).has(REPLAY_WORLD_PARAM)) return null;
    const frame = win?.frameElement;
    if (!frame) return null;
    const host = (frame as unknown as Record<symbol, unknown>)[REPLAY_WORLD_KEY] as Partial<ReplayWorldHost> | undefined;
    if (!host || typeof host.disc !== 'function' || typeof host.client !== 'function' || typeof host.attached !== 'function' || typeof host.failed !== 'function') return null;
    if (host.ready !== undefined && typeof host.ready !== 'function') return null;     // RV2-03: optional, but a function when there
    if (host.details !== undefined && typeof host.details !== 'function') return null; // E17: the same
    if (host.scoreboard !== undefined && typeof host.scoreboard !== 'function') return null;
    if (host.padHeld !== undefined && typeof host.padHeld !== 'function') return null; // LUI-15: the same
    if (host.padShared !== undefined && typeof host.padShared !== 'function') return null; // LUI-17: the same
    if (host.padMasked !== undefined && typeof host.padMasked !== 'function') return null; // LUI-17 mend: the same
    return host as ReplayWorldHost;
  } catch {
    return null;
  }
}

/**
 * The page's deps for the world's watcher: the host's client factory (`NetPageDeps.client`), handed the page's own hooks
 * (`page`, RV-7c-2: the thrower's records and the hull, as the developer's replay mode hands `replayClient` them).
 */
export function replayWorldDeps(host: ReplayWorldHost, page?: ReplayPageHooks): { client: (opts: NetOptions, walk: NetWalk) => NetClient } {
  return { client: (opts, walk) => host.client(opts, walk, page) };
}

/**
 * The test room entered as the world, once at its start: its own chrome away (the backtick's `chrome-hidden` state, and
 * the site bar), and the handed disc (an image or, DA-4, a folder) opened by its own `openDisc` (an image or a folder
 * checked first, DA.R8, LATER 954) when nothing is served -- as an image dropped
 * while the page came up is (`main.ts` `bootSource`'s pending disc). The kept copy (LATER 322) is asked of the worker at
 * once, checked at its extraction (`../../discSource` `discOpener`). No disc handed: the test room's own disc page asks.
 */
export function enterReplayWorld(doc: Document, host: ReplayWorldHost, openDisc: (disc: HandedDiscRequest) => void, served: boolean): void {
  doc.body.classList.add('chrome-hidden');
  const bar = doc.getElementById('site-links');
  if (bar) bar.style.display = 'none';
  if (served) return;
  const disc = host.disc();
  if (disc) openDisc(disc);
}
