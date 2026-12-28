import { dropWrongPick, pickForUnnamedConsole, wrongPickAsked, wrongPickStep, XBOX_PICK_CONFIRM } from '../xboxSetup';
import { ownNameShown } from '../streamerMode';
import { cueFor, cueSnap, type CueSnap, type UiCue } from './sounds';
import { CROUCH_BIND, DRAFT_PRIMARY_ONLY_WORDS, FEATURE_BIND_BASE, STICK_BIND_BASE, type BindingEvent, type PadBinding } from '../padBinding';
import { TOUCHPAD_CROUCH_TOAST, applyPressureDefault, boundKeys, takeBindsNotice } from '../controllerInput';
import { MOBILE_LAYOUT_ROW } from '../mobileLayout';
import { MODS_LINK_ROW } from './texturePackSetting';
import { STANCE_MODE_WORDS, controllerStanceMode, defaultController, setControllerStanceMode, STANCE_SPLIT_BOUNDS_ADAPTATION, controllerStanceSplit, resetControllerStanceSplit, setControllerStanceSplit } from '../startupSettings';
import { extractPress } from './render/extract';
import { senderButtons } from './render/discShare';
import { SEND_LINK_COPIED, SEND_TITLE, SENDER_TITLE, SHARE_CODE_BAD, SHARE_TITLE } from '../discShareWords';
import { hostBusy } from '../discShareView';
import { PRESSURE_SETUP_CONNECT_ROW, PRESSURE_SETUP_STEP_IDS, PRESSURE_SETUP_TEST_ROW, STANCE_SPLIT_STOPS, pressureSetupKey, pressureSetupLive, pressureSetupTick, resetPressureSetupReadout } from './render/pressureSetup';
import { pressurePad } from '../pressurePad';
import { DEAD_VALUES, PAD_DEAD_ZONE_LABEL, PAD_DEAD_ZONES_RESET_WORDS, REMAP_FINISH_TOAST, REMAP_STANCE_ROW, TEACH_BUSY_WORDS, TEACH_CANCELLED_WORDS, TEACH_FIRST_WORDS, TEACH_SKIPPED_WORDS, UNBIND_HOLD_MS_ADAPTATION, conflictOffer, pressureConnectedToast, remapActionOfRow, remapActionRow, remapDeadSide, remapBindOfRow, remapDeadRow, remapExtraAt, remapExtras, remapFeatureAt, remapLock, remapOwnRows, remapRowAcrossModes, remapRowCount, remapSlotRow, rowOfPhysical, secondsLeft, slotSetWords } from './render/remap';
import { PAGE_FEATURES } from '../padExtras';
import {
  CATS, DISC_SOURCES, HOME_CATEGORY, INSTALL_APP_ROW, KEPT_DISC_ROW, SHARE_SEND_ROW, XBOX_HOST_DOWNLOAD_ROW, XBOX_HOST_GUIDE_ROW, LOADOUT_SAVE_ROW, OVERLAY_LOCK_WORDS, PERSONA_DELETE_ROW, PERSONA_EDIT_ROWS, PERSONA_GENDER_ROW, PERSONA_NEW_CREATE_ROW,
  accountItems, MODS_DROP_ROW, MODS_FIRST_PACK_ROW, MODS_TEXTURE_ROW, modsRowCount, modsTestHdRow, PERSONA_NEW_GENDER_ROW, PERSONA_NEW_ROWS, PERSONA_PHRASE_ROW, PERSONA_TOWN_ROW, REMAP_ROW, canChangeRow, canResetRow, cardNames, deployChecks, discSource, homeItems, isToggleRow, loadoutRows, optRowsNow, PANEL_LINK_ROW, panelOfLinkRow, themePicks, loadoutSideItems, serverItems, serverRowCount,
  optCategories, optTabs, overGame, personaEditLock, replayRows, replayStatus, roomFull, normalize, playNeed, roundRunning, selectedRoom, sessionLock, signInFresh, startHeldLine, startReady, visibleRooms, browseRows, BROWSE_KINDS, BROWSE_CLASSIC, BROWSE_CUSTOM, customShown,
  inputReady, DEPLOY_NEED_LINES, launchCheckRows, launchCheckStart, launchCheckTitle, LAUNCH_DEPLOY_ROW, LAUNCH_DISC_ROW, LAUNCH_PAD_ROW, LAUNCH_PADSET_ROW, LAUNCH_SEND_ROW, LAUNCH_SHARE_ROW, LAUNCH_SKIP_ROW,
  SEND_MENU_ROW, SEND_PAGE, pageHoldsUnsaved, sendAt, sendInMenu, sendState, sendTargets, sourceMenuRows, waysOf,
  type Adapters, type Button, type ConsoleState, type FieldTarget, type LoadoutLocked, type LoadoutOutcome, type LoadoutSide, type PersonaOutcome,
  type PrivacyNotice, type QuickSignIn, type ReplaysMore, type ReplayWatch, remapStickAt,   // LUI-20: `viewerPress`'s handle
} from './state';
import { SKIP_MENU_ROW, setSkipMenu, skipMenuOn } from './skipMenu';
import { optCatIndex } from './state';   // LUI-2: a tab id from before the rail opens the tab it moved to
import { clearInviteTaken } from '../inviteHost';
import { REPLAY_ROUND_WORDS } from '../modern/replays/view';
import { hasViewerPad, PAD_L3, PAD_SELECT, PAD_START, type ViewerPadAct } from '../modern/replays/viewerKeys';   // LUI-17
import type { PadLike } from './input';                             // LUI-17: the pads `viewerFrame` reads
import { LOADOUT_UNOFFERED_WORDS } from './render/loadouts';
import { editorRows, fieldMeta, normalizeProfile, personaItems, recordRows } from './render/profile';
import { BRIEFING_CROSS_WORDS, briefingCardFlips, briefingCrossWords, customItems, flipBriefingCard, forgetFocus, lobbyGameItems, lobbyRoomItems, normalizeLobbies, roomTabOf, roomTabRows } from './render/lobbies';
import type { LauncherNav, LauncherSnap } from './history';
import type { LinkedAccounts, LinkedControl } from './linked';
import { settleLoadoutDeepLink } from './routes';
import { isCommunityAct, openDiscord, openGithub, openNewTab } from './communityLinks';
import { copyLauncherAddress, installCopyOffered } from '../pwa/install';
import { inert } from './state';                                     // LUI-1: `handledKeys` reads a coming or locked row
import { replayMatchOf, reportRowCount } from './render/report';      // LUI-19: the match report

/**
 * LR-25 (the LR-24 review's F1): a gamepad press is no user gesture, so a browser refuses the disc's chooser then; the line
 * that says how to open it (the source menu's pad press, and since the LR-36 fold the launch check's disc row).
 */
const POINTER_CHOOSER_WORDS = 'Choose your disc with the pointer: a browser opens its chooser only for a click or a tap';
/**
 * RB-5 (product track; a browser adaptation, OT.R28): a gamepad press is no user activation, so a browser opens neither a
 * new tab (`window.open`: Experiments' Forge and Test room) nor a file chooser (the MODS drop row) for one. A pad's
 * Cross there says how on the legend's line, and no toast claims what did not happen; a click, a tap and a key do it
 * (`keyGesture`, `S.input`).
 */
export const NEW_TAB_POINTER_WORDS = 'Open it with the pointer or a key: a browser opens a new tab only for a click, a tap or a key';
/**
 * Lane X2 (a browser adaptation; the controller's ruling, product-track taste): a pad's Cross on System's Xbox host rows.
 * On an Xbox the pad is the input and the app is installed from a PC, so the line carries the address itself, for a PC,
 * instead of `NEW_TAB_POINTER_WORDS` (the Discord row keeps those).
 */
export function xboxHostPadWords(rowId: string, url: string): string {
  return `${rowId === XBOX_HOST_DOWNLOAD_ROW ? 'Download' : 'Open'} this on a PC: ${url}`;
}
/**
 * RB-45 (b), wave 1's review (product track; a browser adaptation, OT.R28): the Install app dialog where the page can
 * install (Chromium's held prompt) -- `prompt()` runs only from a trusted click (`../pwa/install`), so a pad's Cross there
 * says how on the legend's line. Where it cannot, Cross is the Copy launcher address (`copyLauncherAddress`).
 */
export const INSTALL_POINTER_WORDS = 'Install with the pointer: a browser installs an app only for a click or a tap';
/**
 * DS3-PRESSURE (a) (product track; a browser adaptation, OT.R28 -- nothing of the game): WebHID's `requestDevice` opens its
 * device chooser only for a user activation, and a gamepad press is none -- Chrome refuses it and the row's toast showed
 * the raw error. A pad's Cross on the Pressure controller setup's Connect step says how on the legend's line, as LR-25's disc chooser
 * (`POINTER_CHOOSER_WORDS`) and RB-5's rows do; a click, a tap and a key connect (`gesture`).
 */
export const PRESSURE_CONNECT_POINTER_WORDS = 'Choose Connect with the mouse or a key: a browser opens its device chooser only for a click, a tap or a key';
export const MODS_CHOOSER_POINTER_WORDS = 'Choose a pack with the pointer, or drop it on this screen: a browser opens its chooser only for a click, a tap or a key';
/** RB-5: the toast Square's first press on a MODS pack says; the second removes it (the legend's Square is "Remove"). */
export const modsRemoveAsk = (name: string): string => `Remove ${name}? Press Remove again to remove it.`;

/**
 * The console launcher's grammar: one press handler per context (the S2U Briefing design system's "Console launcher"
 * prototype, its actions -- `toast`, `legendError`, `chooseDisc`, `openSignIn`, `account`, `start`, `doAct`,
 * `roomPick`, `optStep`, `optAction`, `siType` / `siSubmit` / `siKey` -- and `press(b)` / `pressSignIn(b)` /
 * `flipState`; its "Controller UI" section 2's table). Cross confirms and Circle backs everywhere; Triangle is the
 * account; L1 / R1 the menu; L2 / R2 a screen's filter, the keyboard's Shift / Done, or else a page of a list taller
 * than its pane (CX-12, `pageList`); Options is START from anywhere
 * but the keyboard. The click handler is here too (`pointer`), since it does the same verbs. A browser adaptation with
 * no original (the project's own launcher page, OT.R28): the launched game's flow is not touched.
 */

/** What the controller asks of the page. */
export interface Host {
  editMobileLayout?(): void;
  render(): void;
  /** Says `text` to assistive technology (the page's `#live` region). */
  announce(text: string): void;
  /** Re-reads the root scale (Interface size changed). */
  fit(): void;
  /** The hand-over (slice 3): stop reading the page's inputs, read them again, give the window to the front end. */
  suspend?(): void;
  resume?(): void;
  takeDown?(): void;
  /** Browser adaptation: logical menu presses drive local glyph feedback and the focused row's Cross mark. */
  pressed?(b: Button): void;
  /** OVERLAY-CONSOLE: Circle at the top of the overlay's console asks its host to close it (back to the game). */
  close?(): void;
  /**
   * CX-12: the rows in a page of the list holding the focused row -- its pane's height in rows -- when that list is taller
   * than its pane; null when it fits (`./render/frame` `pageRows`). Absent, nothing pages.
   */
  page?(): number | null;
  /** Browser adaptation: scroll the current read-only modal by part of its visible page, bounded to its content. */
  scrollDialog?(direction: -1 | 1): void;
  /**
   * LUI-6: scroll the Server status card's body a step (`./render/server` `scrollServerCard`), answering whether it moved --
   * false at its end -- so a long announcement is read whole by pad. Absent, nothing scrolls and the focus moves.
   */
  scrollCard?(direction: -1 | 1): boolean;
}

/** CX-12: the list L2 / R2 page on a screen -- its focused row, its length, and how the focus moves. */
export interface PagedList { at: number; count: number; set(i: number): void }

/**
 * CX-12 (the design's controls page names it; CX-11's lists scroll): the list L2 / R2 page here, or null where they are
 * the screen's own or nothing is paged -- every dialog (the keyboard's Shift and Done are its L2 / R2), Browse rooms (its
 * filter roller), Options' tabs, the Disc source dropdown open, a binding listened for, a screen with no list drawn. The
 * lists: Home's category actions, the replays, Options' rows, the button mapping's rows, the loadouts' list and editor,
 * the persona list, its editor and the new persona's form, the Service record, a room's games and players, a game's
 * lines, Custom matches, and (RB-5) the Server screen's and the MODS screen's rows. A browser adaptation with no original
 * (OT.R28).
 */
/**
 * The owner, 2026-11-19 (in coreA's seat): "remove github and discord from the selection for controller". Home's rows the
 * pad walks: those before the first community link (Discord, GitHub: `COMMUNITY_ACTS`), which the pointer alone reaches.
 * The arrow keys are the pad's presses here (the keymap), so they follow this rule; Tab and the mouse still reach both
 * links. A browser adaptation.
 */
export function padRows(items: readonly { act: string }[]): number {
  const first = items.findIndex((x) => isCommunityAct(x.act));
  return first > 0 ? first : items.length;
}

export function pageList(S: ConsoleState, A: Adapters): PagedList | null {
  if (S.overlay) return null;
  const list = (at: number, count: number, set: (i: number) => void): PagedList | null => (count > 1 ? { at, count, set } : null);
  switch (S.screen) {
    case 'home': return S.src.open || S.thm.open || S.chk.open ? null   // LR-36: the launch check holds the pad
      : ((n) => list(Math.min(S.item[S.cat] ?? 0, n - 1), n, (i) => { S.item[S.cat] = i; }))(padRows(homeItems(CATS[S.cat]!.id, S, A)));
    case 'replays': return list(S.rp.row, replayRows(A).length, (i) => { S.rp.row = i; });
    case 'options': return S.opt.zone !== 'rows' ? null : list(S.opt.row, optRowsNow(S, A).length, (i) => { S.opt.row = i; });
    case 'remap': {
      const m = A.remap?.current() ?? null;
      return !m || m.listening() >= 0 ? null : list(S.rm.row, remapRowCount(m), (i) => { S.rm.row = i; });
    }
    case 'pressureSetup': return list(S.ps.row, PRESSURE_SETUP_STEP_IDS.length, (i) => { S.ps.row = i; });   // DS3-SXS
    case 'loadoutSides': return list(S.lo.row, 2, (i) => { S.lo.row = i; });
    case 'loadouts': return A.loadouts?.list().kind === 'ok' ? list(S.lo.row, loadoutRows(A).length, (i) => { S.lo.row = i; }) : null;
    case 'loadout': return A.loadouts?.editor().kind === 'ok' ? list(S.lo.edit, LOADOUT_SAVE_ROW + 1, (i) => { S.lo.edit = i; }) : null;
    case 'persona': return A.profile ? list(S.pf.row, personaItems(A).length, (i) => { S.pf.row = i; }) : null;
    case 'personaEdit': {
      const v = S.pf.id === null ? null : A.profile?.editor(S.pf.id) ?? null;
      return v?.kind === 'ok' ? list(S.pf.edit, PERSONA_EDIT_ROWS, (i) => { S.pf.edit = i; }) : null;
    }
    case 'personaNew': return A.profile ? list(S.pf.nw.row, PERSONA_NEW_ROWS, (i) => { S.pf.nw.row = i; }) : null;
    case 'record': return A.profile ? list(S.pf.rec, recordRows(A).length, (i) => { S.pf.rec = i; }) : null;
    case 'room': return null;                                         // LUI-12: L2 / R2 switch the card; the list scrolls by focus
    case 'game': return list(S.lb.grow, lobbyGameItems(A, S.lb.game).length, (i) => { S.lb.grow = i; });
    case 'custom': return A.custom ? list(S.lb.crow, customItems(S, A).length, (i) => { S.lb.crow = i; }) : null;
    // RB-5; LUI-6: the announcement stop, where L2 / R2 page the card itself (`pressServer`)
    case 'server': return S.sv.row >= serverItems(A).length ? null : list(S.sv.row, serverRowCount(A), (i) => { S.sv.row = i; });
    case 'mods': return list(S.md.row, modsRowCount(A), (i) => { S.md.row = i; });                     // RB-5
    default: return null;                                             // Browse rooms: L2 / R2 its filter roller
  }
}

/**
 * LUI-1 (lane UI, the truthful hint bar; product track, a browser adaptation with no original, OT.R28): what each
 * screen's press handler does now with each button it takes -- a short word per press (two buttons that do the same
 * thing carry the same word), read off the handler's own branches and their conditions, each case naming its handler.
 * The legend names only these buttons, each thing once (`./render/legend` `prompts`). START (`options`) is the
 * cluster's, never a prompt, and L2 / R2 paging a long list is `pageList`'s, so neither is here. Null where no table is
 * kept: a dialog (each keeps its prompts beside its own handler), Home with a drop-up or Play's panel open, and the
 * button mapping screen (its listen and teach states are its own, `pressRemap`).
 * LUI-17 (RB.R9): the replay viewer over the page keeps one (`viewerHandled`): there START opens the replay menu
 * (no START cluster is drawn under it), and L3 and SELECT -- buttons the console's walk never reads -- are named too.
 * KEPT-DISC-WAIT: a START held (`holdStart`) takes Circle before any screen does, as `pressNow` has it.
 */
export type HandledButton = Button | 'l3' | 'select';
export type HandledKeys = Partial<Record<HandledButton, string>>;
/** LUI-1: a press that only says why it cannot (a locked or coming row, a refusal): it is not offered on the bar. */
export const SAYS_WHY_KEY = 'says-why';
/** LUI-1 (RB-5): a Cross a pad cannot do -- a new tab or a chooser waits for a click, a tap or a key; it says so. */
export const POINTER_KEY = 'pointer';
/** LUI-1: the words a pointer-only Cross reads in place of Select or Open. */
export const POINTER_PROMPT_WORDS = 'Open with the pointer';
/** LUI-1: a pointer-only Cross's prompt -- its own verb kept, "with the pointer" after it (Select and Open read as one). */
export const pointerPrompt = (label: string): string => (label === 'Select' || label === 'Open' ? POINTER_PROMPT_WORDS : `${label} with the pointer`);

/** LUI-1: what `doAct(act)` does on a pad's Cross (`doAct`): a new tab waits for the pointer, a coming or locked row says why. */
function actKey(S: ConsoleState, A: Adapters, act: string): string {
  const k = act.indexOf(':') < 0 ? act : act.slice(0, act.indexOf(':'));
  if (k === 'page' || k === 'discord' || k === 'github') return POINTER_KEY;
  if (k === 'leaderboard' && !(S.mode === 'page' && !pageHoldsUnsaved(S, A) && A.server.openPageHere)) return POINTER_KEY;
  return inert({ act }) ? SAYS_WHY_KEY : act;
}

/** LUI-1: a locked loadouts screen's Cross (`loadoutLocked`): sign in, choose the disc (over a game the lock's line), or the line. */
function lockKey(S: ConsoleState, v: LoadoutLocked): string {
  if (v.lock === 'sign-in') return 'signin';
  return v.lock === 'disc' && !overGame(S) ? 'disc' : SAYS_WHY_KEY;
}

/**
 * LUI-17 (RB.R9; the launcher submenus plan, "The replay pad map"): the replay viewer's table -- `press`'s viewer overlay
 * branch and, for L3, `viewerFrame`. The D-pad walks the viewer's controls (on the seek bar Left and Right
 * seek), Cross presses the focused control, Circle closes (an inner layer first). With a recording open (`mapped`):
 * START the replay menu, L1 / R1 10 s, L2 / R2 the rounds, L3 the followed player's next kill, SELECT
 * the world's scoreboard (the world reads it; the bar names it). The menu open: the walk, Cross, and Circle or START close
 * it. Triangle backs out of the native menu. Outside it, Triangle and Square belong to the world.
 */
function viewerHandled(A: Adapters): HandledKeys {
  const w = A.replays.watching?.() ?? null;
  // LUI-17 mend (the reviewers' fix; the coordinator's ladder): the world focused, the pad is the world's -- its D-pad, Cross,
  // Triangle, Square and SELECT (`world-...`: the frame reads them, this handler asks nothing of the viewer) -- and Circle
  // the way back to the controls. Nothing of the pad map: it stands down there (`ReplayWatchPad.pad`).
  if (hasViewerPad(w) && w.worldFocused()) {
    return {
      circle: 'back', options: 'menu', cross: 'world-free', left: 'world-player', right: 'world-player', up: 'world-scenic', down: 'world-scenic',
      triangle: 'world-in-view', square: 'world-up', select: 'world-scoreboard',
    };
  }
  const f = w?.focused() ?? null;
  const k: HandledKeys = { up: 'move', down: 'move', circle: 'close' };
  if (f?.kind === 'seek') { k.left = 'seek'; k.right = 'seek'; } else { k.left = 'move'; k.right = 'move'; }
  if (f?.kind === 'control') k.cross = 'press';
  if (!hasViewerPad(w) || !w.mapped()) return k;
  if (w.menuOpen()) {
    k.circle = k.options = k.triangle = 'close-menu';
    // Options draws its own button prompts in the match frame.
    if (w.settingsOpen?.()) k.square = k.l1 = k.r1 = k.l2 = k.r2 = 'settings';
    return k;
  }
  k.options = 'menu';
  k.l1 = 'jump'; k.r1 = 'jump';
  k.l2 = 'round'; k.r2 = 'round';
  k.l3 = 'next-kill';
  k.select = 'scoreboard';
  return k;
}

/**
 * LUI-20 (the launcher submenus plan, row LUI-20): the replay viewer's press -- `press`'s viewer overlay branch and its
 * pad-map half (was `viewerPad`), moved here unchanged as one pure function so that the launcher's console and the public
 * replay page (`./render/replayPublic.ts`, no console booted) run the one branch. `w` the watch handle; `close` what
 * Circle does past the handle's inner layers (the console closes the viewer; the public page goes Back).
 * BXR-2: START is the poll's nonrepeating OPTIONS press in both the world and the controls. Circle still backs
 * out one layer at a time. The rest of the world's pad never reaches the controls.
 */
export function viewerPress(w: ReplayWatch | null | undefined, b: Button, o: { close(): void }): void {
  if (b === 'options' && hasViewerPad(w)) { w.pad('menu'); return; }
  if (hasViewerPad(w) && w.worldFocused() && b !== 'circle') return;
  if (b === 'circle') { if (!(w && 'back' in w && typeof w.back === 'function' && w.back() === true)) o.close(); return; }
  if (hasViewerPad(w) && w.menuOpen() && (b === 'triangle' || w.settingsOpen?.())) { w.press(b); return; }
  if (b === 'cross') { if (w?.focused()?.kind === 'control') w.press(b); return; }
  if (b === 'up' || b === 'down' || b === 'left' || b === 'right') { w?.press(b); return; }
  if (!hasViewerPad(w)) return;
  const act: ViewerPadAct | null = b === 'l1' ? 'jump-back' : b === 'r1' ? 'jump-forward' : b === 'l2' ? 'round-back' : b === 'r2' ? 'round-forward' : null;
  if (act && !w.menuOpen()) w.pad(act);
}

/**
 * LUI-20 (the reviewers' fix-before-landing (B)): who holds the viewer's pad now -- the world itself (its surface or frame
 * focused, the mend's stand-down), the replay menu, or the viewer's controls; null with no handle. When it changes under a
 * held input (Circle handing the world back, START opening the menu, a click on the world), the pad poll spends every
 * control held at that moment until it is let go (`./input`, as a stand-down; `./render/replayPublic` the same), so a held
 * stick never walks or seeks the new owner at once.
 */
export function viewerOwner(w: unknown): 'world' | 'menu' | 'controls' | 'scoreboard' | null {
  if (!hasViewerPad(w)) return null;
  if (w.boardHeld?.()) return 'scoreboard';
  return w.worldFocused() ? 'world' : w.menuOpen() ? 'menu' : 'controls';
}

export function handledKeys(S: ConsoleState, A: Adapters): HandledKeys | null {
  const k = screenKeys(S, A);
  return k && S.startHeld && !S.accountOpen && !S.overlay ? { ...k, circle: 'cancel-start' } : k;
}

/** `handledKeys` of the screen itself, or of what is open over it. */
function screenKeys(S: ConsoleState, A: Adapters): HandledKeys | null {
  if (S.accountOpen) return { circle: 'close' };                     // `pressNow`: the account menu takes Circle alone
  if (S.overlay === 'viewer') return viewerHandled(A);               // LUI-17
  if (S.overlay) return null;
  const signedIn = A.session.signedIn();
  const account = signedIn ? 'account' : 'signin';                   // `account`: Profile, or the sign-in
  const k: HandledKeys = {};
  const walk = (): void => { k.up = 'move'; k.down = 'move'; };
  // CX-LOBBIES: Clear target and the lobby's Refresh, as the legend has offered them (a lost session offers no Refresh).
  const clears = A.rooms.room !== undefined && selectedRoom(S, A) !== null;
  const refreshable = A.rooms.refreshable?.() ?? true;
  switch (S.screen) {
    case 'home': {                                                    // `pressNow`, Home's branch
      if (S.src.open || S.thm.open || S.chk.open) return null;
      const cat = CATS[S.cat]!;
      const items = homeItems(cat.id, S, A);
      const it = items[S.item[S.cat] ?? 0];
      walk();
      k.left = 'category'; k.right = 'category'; k.l1 = 'category'; k.r1 = 'category';
      if (it) k.cross = actKey(S, A, it.act);
      if (S.mode === 'overlay') k.circle = 'back-to-game';
      k.triangle = account;
      if (it?.source || (it?.act === 'play' && deployChecks(S, A)[0]?.source)) k.square = 'source';
      else if (cat.id === 'replays' && items[0]) k.square = actKey(S, A, items[0].act);
      return k;
    }
    case 'rooms': {                                                   // `pressNow`, Browse rooms' branch; `roomPick`
      const c = browseRows(S, A)[S.rooms.row];
      const r = visibleRooms(S, A)[S.rooms.row];
      walk();
      k.left = 'show'; k.right = 'show';
      if (c?.kind === 'custom') k.cross = overGame(S) ? SAYS_WHY_KEY : 'join';
      else if (r?.kind && signedIn) k.cross = 'open';
      else if (r && S.mode !== 'overlay') k.cross = signedIn ? 'pick' : 'signin';
      k.circle = 'back';
      if (S.rooms.kind === BROWSE_CUSTOM ? !!A.custom : refreshable) k.square = 'refresh';
      if (clears) k.l1 = 'clear';
      // LUI-9: the filter is under Triangle (Search and filter, with or without a name search); L2 / R2 take nothing here.
      k.triangle = 'search-and-filter';
      return k;
    }
    case 'replays': {                                                 // `pressNow`, the replays' branch
      walk();
      if (replayRows(A).length) k.cross = 'watch';
      else { const st = replayStatus(A); if (st) k.cross = actKey(S, A, st.act); }
      k.circle = 'back';
      k.square = 'refresh-replays';
      k.triangle = replayMatchOf(S, A) !== null ? 'report' : account;   // LUI-19: the stored match's report
      return k;
    }
    case 'report': {                                                  // `pressReport` (LUI-19)
      walk();
      k.circle = 'back';
      k.triangle = account;
      return k;
    }
    case 'server': {                                                  // `pressServer`
      const it = serverItems(A)[S.sv.row];
      // LUI-6: on the announcement card (the last stop, no action) Up / Down read it -- they scroll the card, Up leaving at
      // its top -- and Cross does nothing. L2 / R2 scroll it too, unnamed (Read names the reading), so not in the table.
      if (it) { walk(); k.cross = actKey(S, A, it.act); }
      else { k.up = 'read'; k.down = 'read'; }
      k.circle = 'back';
      k.square = 'refresh-server';
      k.triangle = account;
      return k;
    }
    case 'mods': {                                                    // `pressMods`
      walk();
      k.circle = 'back';
      k.triangle = account;
      const m = A.mods;
      if (!m) return k;
      const v = m.view();
      if (S.md.row === MODS_DROP_ROW) k.cross = POINTER_KEY;
      else if (S.md.row === MODS_TEXTURE_ROW) { k.left = 'texture'; k.right = 'texture'; k.cross = 'texture'; }
      else if (S.md.row === modsTestHdRow(v)) { if (m.addTestHdPack) k.cross = 'add-hd'; }
      else {
        const row = v.rows[S.md.row - MODS_FIRST_PACK_ROW];
        if (row) {
          if (row.on !== null) k.cross = 'switch';
          k.square = 'remove';
          if (row.up) k.left = 'order';
          if (row.down) k.right = 'order';
        }
      }
      return k;
    }
    case 'options': {                                                 // `pressNow`: Triangle first, then Settings' branch
      k.triangle = account;
      const o = S.opt;
      const rows = optRowsNow(S, A);
      if (o.panel) {
        const row = rows[Math.max(0, Math.min(o.row, rows.length - 1))];
        const valued = o.panel === 'map-brightness' && !!row?.values;
        walk();
        if (row && (row.action || isToggleRow(row))) k.cross = 'action';   // `optAction`
        k.left = valued ? 'change' : 'back';
        if (valued) k.right = 'change';
        if (o.panel === 'map-brightness' && canResetRow(row, signedIn)) k.square = 'reset';
        k.circle = 'back';
        return k;
      }
      k.l1 = 'tab'; k.r1 = 'tab';
      walk();
      if (o.zone === 'cats') { k.right = 'open'; k.cross = 'open'; k.circle = 'back'; return k; }
      const row = rows[o.row];
      if (row?.values) { k.left = 'change'; k.right = 'change'; } else k.left = 'tabs';
      if (row?.action) k.cross = 'action';
      else if (isToggleRow(row)) k.cross = 'toggle';
      if (canResetRow(row, signedIn)) k.square = 'reset';
      k.circle = 'tabs';
      return k;
    }
    case 'pressureSetup': {                                           // `pressSetup`
      walk();
      if (S.ps.row === PRESSURE_SETUP_CONNECT_ROW) k.cross = POINTER_KEY;   // `setupConnect`: the chooser waits for a gesture
      if (S.ps.row === PRESSURE_SETUP_TEST_ROW) { k.left = 'split'; k.right = 'split'; k.square = 'reset-split'; k.cross = 'reset-split'; }
      k.circle = 'back';
      return k;
    }
    case 'loadoutSides': {                                            // `pressNow`, the sides' branch
      const it = loadoutSideItems(A)[S.lo.row];
      walk();
      if (it) k.cross = actKey(S, A, it.act);
      k.circle = 'back';
      k.triangle = account;
      return k;
    }
    case 'loadouts': {                                                // `pressLoadouts`, the list
      if (!A.loadouts) return null;                                   // every press goes Home
      const v = A.loadouts.list();
      const r = loadoutRows(A)[S.lo.row];
      walk();
      if (v.kind === 'locked') k.cross = lockKey(S, v);
      else if (v.kind === 'failed') k.cross = 'retry';
      else if (r) k.cross = r.state === 'unoffered' ? SAYS_WHY_KEY : 'open';
      k.circle = 'back';
      k.triangle = account;
      return k;
    }
    case 'loadout': {                                                 // `pressLoadouts`, the editor
      if (!A.loadouts) return null;
      const v = A.loadouts.editor();
      k.circle = 'back';
      if (v.kind !== 'ok') { if (v.kind === 'locked') k.cross = lockKey(S, v); return k; }
      const r = S.lo.edit;
      walk();
      if (r < LOADOUT_SAVE_ROW) { k.left = 'change'; k.right = 'change'; }
      if (r === LOADOUT_SAVE_ROW) k.cross = 'save';
      if (r >= 1 && r < LOADOUT_SAVE_ROW) k.square = 'save';
      if (!v.busy) k.triangle = 'defaults';
      return k;
    }
    case 'persona': case 'personaEdit': case 'personaNew': case 'record': {   // `pressProfile`: Triangle first
      const P = A.profile;
      if (!P) return null;                                            // every press goes Home
      k.triangle = account;
      if (S.screen === 'persona') {
        const it = personaItems(A)[S.pf.row];
        walk();
        k.circle = 'back';
        if (it?.locked) k.cross = SAYS_WHY_KEY;
        else if (it?.kind === 'persona' && it.id) k.cross = 'edit';
        else if (it?.kind === 'new' && it.retry) k.cross = 'retry';
        else if (it?.kind === 'new' && it.verb) k.cross = 'new';
        else if (it?.kind === 'match-name') k.cross = 'field';
        return k;
      }
      if (S.screen === 'personaEdit') {
        const v = S.pf.id === null ? null : P.editor(S.pf.id);
        k.circle = 'back';
        if (!v || v.kind !== 'ok') return k;
        const r = S.pf.edit;
        walk();
        if (r === PERSONA_GENDER_ROW) { k.left = v.locked ? SAYS_WHY_KEY : 'gender'; k.right = k.left; }
        if (v.locked) k.cross = SAYS_WHY_KEY;
        else if (r === PERSONA_TOWN_ROW) k.cross = 'field';
        else if (r === PERSONA_GENDER_ROW) k.cross = 'gender';
        else if (r === PERSONA_DELETE_ROW) k.cross = 'delete';
        else if (r >= PERSONA_PHRASE_ROW && editorRows(v)[r]?.phrase) k.cross = 'field';
        return k;
      }
      if (S.screen === 'personaNew') {
        const n = S.pf.nw;
        walk();
        k.circle = 'cancel';
        if (n.row === PERSONA_NEW_GENDER_ROW) { k.left = 'gender'; k.right = 'gender'; k.cross = 'gender'; }
        else if (n.row === 0 || n.row === 1) k.cross = 'field';
        else if (n.row === PERSONA_NEW_CREATE_ROW) k.cross = 'create';
        return k;
      }
      const v = P.record();
      walk();
      k.circle = 'back';
      if (v.kind === 'signed-in') k.square = 'retry-record';
      if (v.kind === 'signed-out') k.cross = 'signin';
      else if (v.record.kind === 'failed') k.cross = 'retry-record';
      return k;
    }
    case 'room': case 'game': case 'custom': {                        // `pressLobbies`: Triangle first
      k.triangle = account;
      walk();
      if (S.screen === 'custom') {
        const it = customItems(S, A)[S.lb.crow];
        k.circle = 'back';
        if (A.custom) k.square = 'refresh-custom';
        if (it?.kind === 'match' && it.id !== undefined) k.cross = overGame(S) ? SAYS_WHY_KEY : 'join';
        return k;
      }
      if (refreshable) k.square = 'refresh';
      k.circle = 'back';
      if (S.screen === 'room') {
        // LUI-9: L1 / R1 are the Games and Players tabs (never Clear target here); Cross opens a game and, where its words
        // say so (`briefingCrossWords`), makes it the launch target.
        k.l1 = 'tab'; k.r1 = 'tab';
        const it = lobbyRoomItems(A, S.lb.room)[S.lb.row];
        if (it?.kind === 'game' && it.id !== undefined) k.cross = briefingCrossWords(S, A, it.id) === BRIEFING_CROSS_WORDS.target ? 'open-and-target' : 'open';
        if (briefingCardFlips(S, A)) { k.l2 = 'card-view'; k.r2 = 'card-view'; }   // LUI-12: Details or Players, on a game
      } else if (clears) k.l1 = 'clear';
      return k;
    }
    default: return null;                                             // the button mapping screen: its own states
  }
}

/** The OnScreenKeyboard's rows; the wide row (4) is Shift, Space, Delete, Done. */
export const OSK_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl-', 'zxcvbnm._@'] as const;
/** From the wide row, up lands on these columns (OnScreenKeyboard README). */
export const WIDE_COL = [0, 2, 6, 8] as const;
/** The prototype's length cap (name and password), where the session gives none (the sample adapters). */
export const SIGN_IN_TEXT_MAX = 24;
/**
 * The agreement text's scroll per up / down: the step the retired modern panel took (`../modern/agreement/agreement`
 * `MU_AGREEMENT_SCROLL_STEP_ADAPTATION`, 24 CSS px: one of its lines; the original scrolls one SPACING).
 */
export const AGREEMENT_SCROLL_STEP = 24;
/** A sign-in's toast: "Signed in as <name>", and the agreement's line when it was accepted earlier (AGREEMENT-ONCE). */
/** The sign-in's toast; STREAMER-P1 (a browser adaptation): the name reads YOU while Streamer mode's details are Hidden. */
export const signedInWords = (name: string, accepted?: string): string => `Signed in as ${ownNameShown(name)}${accepted ? `. ${accepted}` : ''}`;
/** The Search query's cap: a lobby name is shorter (the original's game name field). */
export const SEARCH_TEXT_MAX = 64;

/** One D-pad step on the on-screen keyboard's grid (OnScreenKeyboard README: the wide row's column map). */
export function oskStep(k: { kr: number; kc: number }, b: Button): void {
  if (b === 'up') {
    if (k.kr === 4) { k.kc = WIDE_COL[k.kc] ?? 0; k.kr = 3; }
    else if (k.kr > 0) k.kr--;
  } else if (b === 'down') {
    if (k.kr === 3) { k.kc = k.kc < 2 ? 0 : k.kc < 6 ? 1 : k.kc < 8 ? 2 : 3; k.kr = 4; }
    else if (k.kr < 4) k.kr++;
  } else if (b === 'left') k.kc = Math.max(0, k.kc - 1);
  else if (b === 'right') k.kc = Math.min(k.kr === 4 ? 3 : 9, k.kc + 1);
}
/** CX-20: the presses that move the focus on a screen (the D-pad and the L1 / R1 shoulders), which the move cue follows. */
const MOVES: readonly Button[] = ['up', 'down', 'left', 'right', 'l1', 'r1'];
export const TOAST_MS = 2600;
/**
 * BAN_TOAST_MS_ADAPTATION (OPS-Q1; a browser adaptation, the console's quick sign-in has no original): how long a banned
 * quick sign-in's words stay as the toast (the main controller's ruling, 2026-11-15; the owner's to change). The next
 * toast replaces it as any toast is replaced; no press dismisses it.
 */
export const BAN_TOAST_MS_ADAPTATION = 20_000;
export const LEGEND_ERROR_MS = 3600;
/** START arms for the design's `dur-signature`, then the launch screen. */
export const ARMING_MS = 360;

export class ConsoleController {
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private errTimer: ReturnType<typeof setTimeout> | undefined;
  private armTimer: ReturnType<typeof setTimeout> | undefined;
  /** CX-14: the open binding machine's subscription, and what its screen last drew (`remapFrame`). */
  private rmOff: (() => void) | null = null;
  private rmKey = '';
  /** LATER 380: the teach pass runs (its end said in its own words), and Not now was chosen (no press begins it again). */
  private rmTeaching = false;
  /** CX-34: the launcher's history. Absent in overlay mode (an iframe must not push the top page's history). */
  private nav: LauncherNav | null = null;
  /** Browser Back left the extraction popover. Its view stays until the run closes; don't draw it back on top. */
  private holdExtract = false;
  /** RB-26: the host's link has opened Play's share area (once a page: `syncHostLink`). */
  private hostLinkOpened = false;
  /** XBOX-PICK-WRONG: the saved Xbox pick was looked at (once a page: `syncWrongPick`). */
  private wrongPickRead = false;
  /** The page where the ephemeral account disclosure was opened. */
  private accountPlace = '';

  constructor(readonly S: ConsoleState, readonly A: Adapters, private readonly host: Host) {
    // CX-LOADOUTS (MU2-10, MU2-12): the loadouts read the round under the overlay live, through the page's reads.
    A.loadouts?.follow(() => roundRunning(S));
    // CX-PERSONA (OT.R60's locks): the persona's edits wait over any game page (the card is the game's), and elsewhere in
    // the overlay while the game holds the account or a round runs -- read live.
    A.profile?.follow(() => personaEditLock(S));
  }

  render(): void {
    this.syncViewer(); this.syncExtract(); this.syncShare(); this.syncHostLink(); this.syncWrongPick(); this.sayReplaysFailure();
    // PERSONA-PERSIST (a), fold B: the quick sign-in's held answer, at the first draw with no dialog open.
    if (this.pendingQuick && this.S.overlay === null) { const r = this.pendingQuick; this.pendingQuick = null; this.applyQuick(r); }
    this.links?.flush();
    // CX-LOADOUTS: the round compared at each draw (its beginning drops the reads in flight, its end asks again), and the
    // screens' being shown (a list left closes its editor).
    this.A.loadouts?.sync(this.S.screen === 'loadouts' || this.S.screen === 'loadout');
    // CX-LOBBIES (MU_LOBBY_POLL_ADAPTATION): Custom matches are read only while they are shown -- their own screen, or
    // LR-37 (9) Browse rooms under ALL or CUSTOM.
    this.A.custom?.sync(customShown(this.S));
    settleLoadoutDeepLink(this.S, this.A);
    normalize(this.S, this.A); normalizeProfile(this.S, this.A); normalizeLobbies(this.S, this.A);
    if (this.S.accountOpen && (this.S.overlay || this.capturing() || this.accountPlace !== `${this.S.screen}:${this.S.cat}`)) this.S.accountOpen = false;
    if (this.keysOf !== this.S.overlay) { this.keysOf = this.S.overlay; this.S.ownKeys = false; }   // LATER 3236: each dialog starts on the on-screen keyboard
    // KEPT-DISC-WAIT: a held START is the press of the place it was made in, over the kept disc alone: gone with either.
    if (this.S.startHeld && (this.heldAt !== this.place() || this.discTaken() || this.A.disc.state() === 'error')) this.dropHeldStart();
    this.host.render();
    this.nav?.sync(this.S, this.A);
  }

  /** LATER 3236: the dialog `ConsoleState.ownKeys` belongs to. */
  private keysOf: ConsoleState['overlay'] = null;

  /** CX-34: page mode only. Called once, before the first draw, after `adopt`. */
  useNav(nav: LauncherNav): void { this.nav = nav; }

  /** `popstate`: the entry's screen, focus and dialog, then a draw (its sync waits until the travel guard is down). */
  applySnap(snap: LauncherSnap): void {
    const S = this.S;
    // Browser Back applies the entry. The screen's own close still has to run: the viewer layer, the binding
    // machine, and the extraction popover are not in the snapshot.
    if (S.overlay !== snap.overlay && (S.overlay === 'linked' || S.overlay === 'signin')) this.cancelSignIn();
    if (S.overlay === 'linked' && snap.overlay !== 'linked') this.A.linked?.dismiss();
    // A history entry contains no sign-in or policy text. Only the live dialog and its decline
    // confirmation may travel between one another. Back releases a pending login, Forward cannot recreate it.
    const policyOpen = (x: Pick<LauncherSnap, 'overlay' | 'confirmKind'>) =>
      x.overlay === 'agreement' || (x.overlay === 'confirm' && x.confirmKind === 'decline');
    if (policyOpen(S) && !policyOpen(snap)) {
      this.notice = undefined;
      S.overlay = null;
      void this.A.session.signOut();
    } else if (!policyOpen(S) && policyOpen(snap)) snap = { ...snap, overlay: null };
    // XBOX-PICK-WRONG: an entry kept from while the question was up does not ask it again once it is answered.
    if (snap.overlay === 'confirm' && snap.confirmKind === 'xbox-pick' && wrongPickStep() !== 'ask') snap = { ...snap, overlay: null };
    if (S.overlay === 'viewer' && snap.overlay !== 'viewer') this.A.replays.watching?.()?.close();
    // DS3-SXS: the Pressure controller setup keeps Button mapping's machine open under it (Back lands on its row).
    const mapping = (x: string): boolean => x === 'remap' || x === 'pressureSetup';
    if (mapping(S.screen) && !mapping(snap.screen)) {
      this.rmOff?.(); this.rmOff = null;
      this.rmTeaching = false;                                         // LATER 380 (#491's re-read, 2)
      this.A.remap?.close();
      this.rmKey = '';
    }
    if ((S.overlay === 'extract' || S.extract) && snap.overlay !== 'extract') {
      this.holdExtract = true;
      this.A.disc.extractAct?.('cancel');
      this.A.disc.extractAct?.('close');
    }
    if (S.overlay === 'share' && snap.overlay !== 'share') S.snd.shut = true;   // DSH-5: Back leaves the sender's dialog shut
    S.accountOpen = false;
    S.screen = snap.screen;
    S.cat = snap.cat;
    S.item = snap.item.slice();
    S.overlay = snap.overlay;
    S.opt = { ...snap.opt };
    S.rooms = { ...snap.rooms, kind: snap.rooms.kind ?? 0 };   // LR-37 (9): an entry from before the filter reads ALL
    S.rp = { ...snap.rp };
    S.sv = { ...snap.sv };
    S.md = { row: snap.md?.row ?? 0 };
    S.rm = { ...snap.rm };
    S.lo = { ...snap.lo };
    S.pf = { ...snap.pf, nw: { ...snap.pf.nw } };
    S.lb = { ...snap.lb };
    S.confirmKind = snap.confirmKind;
    S.confirmRow = snap.confirmRow;
    this.hoverFrom = null;                                            // CX-51 L1: a hover's move stays on its page
    this.render();
  }

  /**
   * DX-3 (FI.R7): the extraction's popover follows the disc adapter's view -- shown, the overlay `extract` (over whatever
   * was open: a disc is chosen from Home or dropped on the window), the focus row the console's own while the phase is the
   * same; gone, the overlay closed.
   */
  private syncExtract(): void {
    const S = this.S;
    const v = this.A.disc.extract?.() ?? null;
    if (this.holdExtract) {
      if (!v) this.holdExtract = false;
      else {
        // A copy is still aborting. Once it pauses, Close is what lets the run finish and drop the view.
        this.A.disc.extractAct?.('close');
        if (S.overlay === 'extract') S.overlay = null;
        S.extract = null;
        return;
      }
    }
    if (v) {
      S.extract = S.extract && S.extract.phase === v.phase ? { ...v, row: S.extract.row } : v;
      if (S.overlay !== 'launch') S.overlay = 'extract';
    } else if (S.overlay === 'extract' || S.extract) {
      if (S.overlay === 'extract') S.overlay = null;
      S.extract = null;
    }
  }

  /**
   * DSH-5 (DSH.R12): the sender's dialog follows the disc share adapter -- a page the pairing link opened (`sender()` a
   * view, not declined) shows it over the launcher page once nothing else is over it (the extraction's popover, a sign-in
   * or the agreement first), until the player closes it; a view gone or declined closes it.
   */
  private syncShare(): void {
    const S = this.S;
    const v = this.A.discShare?.sender() ?? null;
    const live = v !== null && v.phase !== 'declined' && S.mode !== 'overlay' && !S.snd.shut;
    if (S.overlay === 'share' && !live) S.overlay = null;
    else if (live && S.overlay === null) { S.overlay = 'share'; S.snd.row = 0; S.chk.open = false; }
  }

  /**
   * RB-26 (the replay batch plan; DSH.R16): a page a host's link opened (`?discshare-host=<token>`, the adapter's
   * `hostLinked`) opens Play's "Before you deploy" panel on the share's area once, as soon as the launcher page's Home has
   * nothing over it (a sign-in, the agreement, the sender's dialog first), and makes its request against the host. The
   * cursor's one move to Deploy counted as made (`auto`), so a pad waking does not take the area away. It says
   * nothing of the device. Circle then backs out as from the row.
   */
  private syncHostLink(): void {
    const S = this.S;
    const share = this.A.discShare;
    if (this.hostLinkOpened || !share?.hostLinked?.() || S.mode === 'overlay' || S.screen !== 'home' || S.overlay !== null) return;
    this.hostLinkOpened = true;
    S.cat = HOME_CATEGORY;
    S.src.open = false;
    S.thm.open = false;
    S.chk = { open: true, row: LAUNCH_SHARE_ROW, auto: true, share: true };
    if (share.receiver().phase === 'idle') share.request();
    this.host.announce(SHARE_TITLE);
  }

  /**
   * XBOX-PICK-WRONG (`../xboxSetup`): once a page, when the launcher page's Home has nothing over it, a saved Xbox pick on
   * a device that names a part no Xbox has: the question, or the quiet return.
   */
  private syncWrongPick(): void {
    const S = this.S;
    if (this.wrongPickRead || S.mode === 'overlay' || S.screen !== 'home' || S.overlay !== null || S.chk.open || S.start !== 'idle') return;
    this.wrongPickRead = true;
    const step = wrongPickStep();
    if (step === 'quiet') dropWrongPick();
    if (step !== 'ask') return;
    S.overlay = 'confirm'; S.confirmKind = 'xbox-pick'; S.confirmRow = 0;
    this.host.announce(XBOX_PICK_CONFIRM.title);
  }

  /** DSH-5: the sender's dialog -- Up / Down / Left / Right its buttons, Cross the focused one, Circle its No (or Close, Stop). */
  private pressShare(b: Button): void {
    const S = this.S;
    const v = this.A.discShare?.sender() ?? null;
    if (!v) { S.overlay = null; return; }
    const buttons = senderButtons(v);
    S.snd.row = Math.max(0, Math.min(buttons.length - 1, S.snd.row));
    if (b === 'up' || b === 'left') S.snd.row = Math.max(0, S.snd.row - 1);
    else if (b === 'down' || b === 'right') S.snd.row = Math.min(buttons.length - 1, S.snd.row + 1);
    else if (b === 'cross') this.shareSendAct(S.snd.row, S.input === 'pointer' || this.keyGesture);
    else if (b === 'circle') this.shareSendAct(buttons.length - 1, false);
  }

  /** DSH-5: the sender's button `i` (a press or a click; `gesture`, a user activation the disc's chooser needs). */
  private shareSendAct(i: number, gesture: boolean): void {
    const S = this.S;
    const share = this.A.discShare;
    const v = share?.sender() ?? null;
    if (!share || !v) { S.overlay = null; return; }
    const act = senderButtons(v)[i]?.act;
    if (act === 'yes') share.approve();
    else if (act === 'pick') { const code = senderButtons(v)[i]?.code; if (code && share.choose(code)) S.snd.row = 0; }   // DSH-4: a nearby request
    else if (act === 'type') this.openField({ kind: 'share-code' }, '');                                               // DSH-4: the launcher's text field
    else if (act === 'no' || act === 'stop') { share.decline(); S.overlay = null; S.snd.shut = true; }
    else if (act === 'close') { S.overlay = null; S.snd.shut = true; }
    else if (act === 'extract') {
      // DSH.R7: the extraction first (the disc's chooser, in the press's own event), then this dialog asks again.
      if (!gesture) this.legendError(POINTER_CHOOSER_WORDS);
      else { S.overlay = null; this.chooseDisc(); }
    }
  }

  /**
   * DSH-4 (DSH.R12 leaves the sender's entry without the QR to us): Options → App → "Send game files to another device" --
   * the sender's dialog in its code entry (the requests on this network listed, a code typed), over the settings.
   */
  openSender(): void {
    const share = this.A.discShare;
    if (!share) return;
    share.openSend();
    this.S.snd = { row: 0, shut: false };
    this.S.overlay = 'share';
    this.cue('open');
    this.host.announce(SENDER_TITLE);
  }

  /**
   * DSH-5 (DSH.R12): the "Request Game Files (XBOX)" row's area -- expanded on its row (a request made when none stands:
   * a failure stays shown with its Try again), collapsed by Circle or the crumb's Back (a request no device has answered
   * withdrawn; a copy under way goes on, the row saying how far).
   */
  openShare(): void {
    const share = this.A.discShare;
    if (!share) return;
    pickForUnnamedConsole();   // XBOX-PICK-WRONG: a named PC, Mac or phone keeps its picture; a console nothing recognises gets the Xbox one
    this.S.chk.share = true;
    if (share.receiver().phase === 'idle') share.request();
    this.cue('open');
    this.host.announce(SHARE_TITLE);
  }

  closeShare(): void {
    this.endReceiverArea();
    this.cue('back');
  }

  /**
   * DSH-5 (the disc share review's N3): the receiver's area shut, a request no device has answered (requesting or
   * waiting) withdrawn; a copy under way goes on. The review of agent/disc-send-row (F1): also before the send area takes
   * the panel's state (`openSendArea`), so SEND DISC over a waiting request leaves nothing live at central.
   */
  private endReceiverArea(): void {
    const share = this.A.discShare;
    this.S.chk.share = false;
    const phase = share?.receiver().phase;
    if (phase === 'requesting' || phase === 'waiting') share!.cancel();
  }

  /**
   * DSH-10 (the disc share plan, DSH.R17; RB-27's host screen): the "Send Game Files" row's Cross -- only where
   * `sendState` allows (the adapter's `complete()`, DSH.R7); otherwise nothing opens and the legend's line says why. Open:
   * the panel widens on the send area (`chk.send`, its focus on the first target) and the share opens once (`openHost`).
   * The cursor's one move to Deploy counted as made (`auto`), so a pad waking does not take the area away. DSH-11:
   * `fromMenu`, the disc mark's "SEND DISC" -- the menu shut and Play's panel opened on Home's category, as a host's link
   * opens the receiver's area (`syncHostLink`). A browser adaptation, product track.
   */
  openSendArea(fromMenu = false): void {
    const S = this.S;
    const share = this.A.discShare;
    if (!share || S.mode === 'overlay') return;
    const st = sendState(this.A);
    if (!st.ok) { this.legendError(st.line); return; }               // DSH-11: the menu left open
    if (!share.openHost) return;
    if (S.chk.share) this.endReceiverArea();                          // the review's F1: Request's area ends first
    S.src.open = false;
    S.thm.open = false;
    if (fromMenu) { S.cat = HOME_CATEGORY; S.chk = { open: true, row: LAUNCH_SEND_ROW, auto: true, send: true, ix: 0 }; }
    else S.chk = { ...S.chk, open: true, row: LAUNCH_SEND_ROW, auto: true, send: true, share: false, at: undefined, ix: 0, copy: undefined };
    share.openHost();
    this.cue('open');
    this.host.announce(SEND_TITLE);
  }

  /** DSH-10 (Q10's default): Circle or the crumb's Back -- the send area shut and the share ended (`closeHost`); the rows again. */
  closeSendArea(): void {
    const S = this.S;
    S.chk.send = false;
    S.chk.copy = undefined;
    this.A.discShare?.closeHost?.();
    this.cue('back');
  }

  /**
   * DSH-10: Copy link -- the share's link written to the clipboard; where the browser refuses it (a pad's Cross is no user
   * gesture to it) or has none, the area's note says to select the link written above it (CPS-5's pattern).
   */
  private copySendLink(): void {
    const link = this.A.discShare?.host?.().link;
    if (!link) return;
    const S = this.S;
    const done = (k: 'copied' | 'refused'): void => {
      if (!S.chk.send) return;
      S.chk.copy = k;
      if (k === 'copied') this.toast(SEND_LINK_COPIED);
      this.render();
    };
    const clip = (globalThis.navigator as { clipboard?: { writeText(t: string): Promise<void> } } | undefined)?.clipboard ?? null;
    if (!clip) { done('refused'); return; }
    try { void clip.writeText(link).then(() => { done('copied'); }, () => { done('refused'); }); } catch { done('refused'); }
  }

  /**
   * DSH-10 (RB-27's map): the send area holds the pad -- Up / Down walk its targets (the link, the copy, the requests; the
   * ends kept), L2 / R2 a page of them, Cross copies the link or says Yes to the request, Square says No to it, Triangle
   * stops the copy under way, Circle closes the area (the share ends, Q10).
   */
  private pressSend(b: Button): void {
    const S = this.S;
    const share = this.A.discShare;
    const v = share?.host?.();
    if (!share || !v) { this.closeSendArea(); return; }
    if (b === 'circle') {
      // The review's F2: while a copy runs, closing stops it -- asked first, as Deploy asks (Q11); else at once (Q10).
      if (v.active) { S.overlay = 'confirm'; S.confirmKind = 'share-close'; S.confirmRow = 0; this.cue('open'); }
      else this.closeSendArea();
      return;
    }
    const t = sendTargets(v);
    const at = sendAt(S, v);
    const i = at === null ? -1 : t.indexOf(at);
    const go = (n: number): void => {
      if (!t.length) return;
      const j = Math.max(0, Math.min(t.length - 1, n));
      S.chk.at = t[j];
      S.chk.ix = j;
    };
    const req = at?.startsWith('req:') ? v.pending.find((r) => `req:${r.id}` === at) : undefined;
    if (b === 'up') go(i - 1);
    else if (b === 'down') go(i + 1);
    else if (b === 'l2') go(i - SEND_PAGE);
    else if (b === 'r2') go(i + SEND_PAGE);
    else if (b === 'cross' && at === 'link') this.copySendLink();
    else if (b === 'cross' && req?.state === 'asked') { share.approveReq?.(req.id); this.cue('confirm'); }
    else if (b === 'square' && req) share.declineReq?.(req.id);
    else if (b === 'triangle' && v.active) share.stopActive?.();
  }

  /** MU2-14e: the replays list's failed page last said (`sayReplaysFailure`), by identity; null, none standing. */
  private saidMore: ReplaysMore | null = null;

  /**
   * MU2-14e (a browser adaptation, OT.R28): a failed page of the replays list -- its end line, drawn with its words when
   * the page fails (`./render/replays` `moreHtml`) -- said once to assistive technology through the page's live region
   * (`Host.announce`, `#live`: in the page's markup before any failure and outside the regions a draw patches, as the
   * remap's refusal and the category's name are said), the failure's title and line in the Replays section's words.
   * Said at the draw that first shows it on the replays screen; a draw with nothing new says nothing; a retry's own
   * failure, a new answer, is said again. A failure answered while another screen is shown is held until the list is
   * shown again, then said (the review's F1: marked said only when said). The end line stays the button it is (its
   * role and its words unchanged).
   */
  private sayReplaysFailure(): void {
    const v = this.A.replays.view?.();
    const m = v?.kind === 'ok' ? v.more : undefined;
    if (m?.kind !== 'failed') { this.saidMore = null; return; }
    if (m === this.saidMore || this.S.screen !== 'replays') return;
    this.saidMore = m;
    this.host.announce(`${m.title}. ${m.words}`);
  }

  dispose(): void {
    this.cancelSignIn();
    this.dropHeldStart();
    clearTimeout(this.toastTimer); clearTimeout(this.errTimer); clearTimeout(this.armTimer);
    this.rmOff?.(); this.rmOff = null;
    this.A.remap?.close();
    this.nav?.dispose();
    this.nav = null;
  }

  /* ---------- actions ---------- */

  toast(t: string, ms: number = TOAST_MS): void {
    this.S.toast = t;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.S.toast = ''; this.render(); }, ms);
  }

  legendError(t: string): void {
    this.S.legendError = t;
    clearTimeout(this.errTimer);
    this.errTimer = setTimeout(() => { this.S.legendError = ''; this.render(); }, LEGEND_ERROR_MS);
  }

  /**
   * The Disc action, the legend's chip and Armory's "Choose disc": the active source's chooser (CX-16, CX.R9: "Only one
   * needs/should be active to launch") -- the image's picker, or the folder's (`chooseFolder`).
   */
  chooseDisc(): void {
    // OVERLAY-CONSOLE (OT.R60): over a game page the disc is the game's (it opened it at its boot): no chooser, its line.
    if (overGame(this.S)) { this.legendError(OVERLAY_LOCK_WORDS.disc); return; }
    if (discSource(this.A) === 'folder' && this.A.disc.chooseFolder) { this.chooseFolder(); return; }
    if (this.discTaken()) return;
    this.dropHeldStart();
    const read = this.A.disc.choose();
    this.render();
    read.then((ok) => { if (ok) this.toast('Disc ready: ' + this.A.disc.title()); this.render(); }, () => { this.render(); });
  }

  /** A disc the player chose is being read: no second chooser over it. The kept disc's check (KEPT-DISC-WAIT) is no choice. */
  private discTaken(): boolean {
    return this.A.disc.state() === 'reading' && !this.A.disc.checking?.();
  }

  /**
   * CX-10a: the folder chooser (`./adapters/disc` `chooseFolder`), called in the press's own event, as `chooseDisc` calls
   * the image's (the browser shows a picker only inside a user activation). The outcome as the image's: the toast names
   * the disc; a picker that fails says the browser's words on the legend's warn line. Since CX-16 the folder source's
   * (`chooseDisc`), no action of its own.
   */
  private chooseFolder(): void {
    const disc = this.A.disc;
    if (!disc.chooseFolder || this.discTaken()) return;
    this.dropHeldStart();
    const read = disc.chooseFolder();
    this.render();
    read.then((ok) => { if (ok) this.toast('Disc ready: ' + disc.title()); this.render(); },
      (e: unknown) => { this.legendError(e instanceof Error ? e.message : String(e)); this.render(); });
  }

  /** `./linked`'s controller, where this build has the part. */
  private linkControl?: { of: LinkedAccounts; is: LinkedControl };
  private get links(): LinkedControl | undefined {
    const of = this.A.linked;
    if (!of) return undefined;
    if (this.linkControl?.of !== of) this.linkControl = { of, is: of.control({
      S: this.S, A: this.A,
      render: () => { this.render(); },
      toast: (words) => { this.toast(words); },
      close: () => { this.host.close?.(); },
      signOut: () => { this.doAct('signout'); },
      password: (slot) => { this.openPassword(slot); },
      checkWays: (ready, unavailable) => { this.checkWays(ready, unavailable); },
      persona: () => { this.openPersona(); },
      agreement: () => { this.openAgreement(); },
      signedIn: (accepted) => { this.toast(signedInWords(this.A.session.persona(), accepted)); },
      notice: (read, choose, verify) => { this.openNotice(read, choose, undefined, verify); },
      request: (switching, login, active) => this.requestSignIn(switching, login, active),
    }) };
    return this.linkControl.is;
  }

  openSignIn(missingName?: string): void {
    const linked = (): boolean => this.links?.first(missingName) ?? false;
    if (linked()) return;
    this.openPassword();
    this.checkWays(linked);
  }

  /** What the server has open, asked while the sign-in sheet waits. `ready` answers whether it took the page over. */
  private checkWays(ready: () => boolean, unavailable?: () => void): void {
    const { S } = this;
    const ways = waysOf(this.A);
    if (!ways || (S.mode !== 'overlay' && ways.apart === undefined) || sessionLock(S)) return;
    // Defer the first overlay read to Sign in or Profiles. Back or a replacement
    // dialog must not be undone when that request completes.
    const si = S.si;
    si.checking = si.busy = true;
    void ways.observe().then(ok => {
      si.checking = si.busy = false;
      if (S.overlay !== 'signin' || S.si !== si) return;
      if (!ok || !ready()) unavailable?.();
      this.render();
    });
  }

  private openPassword(slot?: 1 | 2): void {
    this.S.overlay = 'signin';
    this.S.si = this.freshSignIn();
    if (slot) this.S.si.slot = slot;
    if (this.A.card.namesAt && this.A.linked?.enabled) this.S.si.zone = 'personas';
    // No persona on the card: Add new is the only tile, its name the first field (slice 2; the prototype has one).
    if (cardNames(this.A, this.S.si).length === 0) this.S.si.target = 'name';
  }

  /** Add new's tile (ADD-NEW; the code's name kept): after the card's personas. */
  private another(): number { return cardNames(this.A, this.S.si).length; }

  /** PERSONA-PERSIST (a) (OT.R61 (b)): "Remember me" offered on the sign-in (ticked by default, `signInFresh`). */
  remembers(): boolean { return (!this.S.si.slot || this.S.si.slot === this.A.card.slot()) && (this.A.session.remembers?.() ?? false); }

  /** The sign-in as it opens, Remember me as this browser's player last left it (ROLLING-SIGN-IN); on where nobody chose. */
  private freshSignIn(): ConsoleState['si'] { return signInFresh(this.A.session.rememberChoice?.()); }

  /** The sign-in remembers: offered and ticked. */
  private remembering(): boolean { return this.remembers() && this.S.si.remember; }

  /**
   * PERSONA-PERSIST (a) (OT.R61 (a); SVC-03a step 2): the launcher's load -- not over a game page -- tries the card's
   * remembered persona for this server once (the session adapter's `quick`, which keeps its own once). Success is the
   * agreement, as every sign-in; a refusal opens the sign-in with that persona chosen and its words on the error line --
   * for -978 (the cookie gone) the password asked once, no second try. Fold B: an answer that arrives while another
   * dialog is open (the player's) is held as the one pending step (`pendingQuick`, never two) and shown at the draw that
   * finds no dialog open, so the session never waits in the agreement with no dialog for the player.
   */
  quickSignIn(): void {
    const quick = this.A.session.quick;
    if (!quick || this.S.mode !== 'page' || this.A.session.signedIn()) return;
    quick.call(this.A.session).then((r) => {
      if (!r) { this.render(); return; }
      const S = this.S;
      if (S.overlay !== null && S.overlay !== 'signin') this.pendingQuick = r;   // fold B: shown when it closes
      else this.applyQuick(r);
      this.render();
    }, () => { this.render(); });
  }

  /** Fold B: the quick sign-in's answer held while another dialog was open (one at most). */
  private pendingQuick: QuickSignIn | null = null;

  /** The quick sign-in's answer shown: the agreement, or the sign-in asking the password (`quickSignIn`). Draws nothing. */
  private applyQuick(r: QuickSignIn): void {
    const S = this.S;
    // AGREEMENT-ONCE: an agreement accepted on this browser earlier left the session signed in already; its line is said.
    if (r.ok && r.accepted && this.A.session.signedIn()) {
      S.overlay = null;
      this.toast(signedInWords(this.A.session.persona(), r.accepted));
      if (r.persona.toLowerCase() === this.A.session.persona().toLowerCase()) this.links?.offer();
      return;
    }
    if (this.A.session.signedIn()) return;
    if (r.ok) {
      if (this.A.session.persona() === '') return;                   // ended meanwhile (START's hand-over): nothing to show
      if (r.next === 'agreement') this.openAgreement();
      else { S.overlay = null; this.toast(signedInWords(this.A.session.persona(), r.accepted)); }
      return;
    }
    // OPS-Q1 (BAN_TOAST_MS_ADAPTATION): a banned account is offered no password: no dialog, its words the toast.
    if (r.banned) { this.toast(r.error, BAN_TOAST_MS_ADAPTATION); return; }
    this.openPassword();
    const i = cardNames(this.A, this.S.si).indexOf(r.persona);
    if (i >= 0) S.si.persona = i; else { S.si.persona = this.another(); S.si.name = r.persona; }
    S.si.zone = 'keys'; S.si.target = 'password'; S.si.kr = 1; S.si.kc = 0;
    S.si.error = r.error;
  }

  private limits(): { name: number; password: number } {
    return this.A.session.limits?.() ?? { name: SIGN_IN_TEXT_MAX, password: SIGN_IN_TEXT_MAX };
  }

  /** Browser adaptation: the header disclosure is ephemeral, independent of route history. */
  toggleAccountMenu(): void {
    if (this.S.overlay || this.capturing()) return;
    this.S.accountOpen = !this.S.accountOpen;
    this.accountPlace = `${this.S.screen}:${this.S.cat}`;
    this.S.src.open = false;
    this.S.input = 'pointer';
    this.cue(this.S.accountOpen ? 'open' : 'close');                  // LR-37 (2): a menu's cues, as the drop-ups'
    this.render();
  }

  /** `quiet`: the menu shut by the pick of one of its items, whose own act says its cue (LR-37 (2)). */
  closeAccountMenu(quiet = false): void {
    if (!this.S.accountOpen) return;
    this.S.accountOpen = false;
    if (!quiet) this.cue('close');
    this.render();
  }

  account(): void {
    if (!this.A.session.signedIn()) this.openSignIn();
    else { const at = Math.max(0, CATS.findIndex((c) => c.id === 'profile')); this.S.screen = 'home'; this.S.cat = at; this.S.item[at] = 0; }
  }

  /** `force`: Q11's question already answered Yes (DSH-10). */
  start(force = false): void {
    if (this.S.accountOpen) return;
    const S = this.S;
    if (S.mode === 'overlay') return;                                 // OVERLAY-CONSOLE: no START over a game page
    if (this.holdStart(() => { this.start(force); })) return;
    if (!startReady(S, this.A)) {
      const disc = this.A.disc.state();
      // CX-16: the line names the active source (the design's words for the image).
      const first = discSource(this.A) === 'folder' ? 'Choose your disc folder first: Cross on Play, or the disc mark.' : 'Choose your disc image first: Cross on Play, or the disc mark.';   // LR-24: Home's Disc item is gone (LR-13); the way now
      this.legendError(disc === 'reading' ? 'Your disc is still being read.' : disc !== 'ready' ? first
        : this.A.controls?.reason() ?? '');
      this.render();
      return;
    }
    if (S.start !== 'idle') return;
    // DSH-10 (RB-26's Q11 default): launching ends the share, so while it is busy -- a copy under way, or requests waiting
    // -- Deploy asks first (`SHARE_DEPLOY_CONFIRM`); No leaves the send area as it was, Yes launches (`force`).
    if (!force && S.chk.send && hostBusy(this.A.discShare?.host?.())) {
      S.overlay = 'confirm'; S.confirmKind = 'share-deploy'; S.confirmRow = 0;
      this.cue('open');
      this.render();
      return;
    }
    S.start = 'arming';
    S.chk.open = false;                                               // LR-36: the launch check shuts as the launch arms
    this.A.disc.hold?.(true);                                         // the image START was pressed for stays the one
    // The seam names the target as it is now: the sign-out the hand-over starts with clears it (slice 3).
    S.launch = { target: selectedRoom(S, this.A)?.name ?? null, error: '' };
    this.render();
    this.armTimer = setTimeout(() => { S.start = 'launching'; S.overlay = 'launch'; this.render(); this.handOver(); }, ARMING_MS);
  }

  /** KEPT-DISC-WAIT: the START held (`holdStart`), told from one dropped and pressed again, and the place it was pressed in. */
  private heldStart: object | null = null;
  private heldAt = '';
  private place(): string { return `${this.S.screen}:${this.S.cat}:${this.S.opt.panel ?? ''}`; }

  /**
   * KEPT-DISC-WAIT (LATER 3239): START, or Play's Cross, pressed while the load is still checking the disc kept in this
   * browser: held, the legend saying so, and `again` -- the same press -- made when the check ends, so it launches, or asks
   * for the disc when none is kept. Circle takes it back, as do another disc (chosen or dropped) and leaving the screen or
   * its category (`render`); a dialog open by then drops it. Answers whether the press was held. A browser adaptation.
   */
  private holdStart(again: () => void): boolean {
    const { S, A } = this;
    if (!A.disc.checking?.() || !A.disc.loaded || S.start !== 'idle') return false;
    if (!S.startHeld) {
      const mine = this.heldStart = {};
      S.startHeld = true;
      this.heldAt = this.place();
      this.cue('confirm');
      this.host.announce(startHeldLine(A));
      void A.disc.loaded().then(() => {
        if (this.heldStart !== mine) return;
        this.dropHeldStart();
        if (S.overlay === null && S.start === 'idle') again();
        this.render();
      });
    }
    this.render();
    return true;
  }

  /** KEPT-DISC-WAIT: the held START let go; answers whether there was one. */
  private dropHeldStart(): boolean {
    const held = this.heldStart !== null;
    this.heldStart = null;
    this.S.startHeld = false;
    return held;
  }

  /** START's hand-over to the original's front end (slice 3; the live page's `launch` adapter). */
  private handOver(): void {
    const launch = this.A.launch;
    if (!launch) return;
    const nav = this.nav;
    // CX-36: strip the launcher snapshot before the game's router inherits the entry. One entry strips on this
    // turn — a fake-timer arming test never flushes a promise scheduled inside the arming callback. Several entries
    // walk back first (that `history.go` is a later turn); Circle during it leaves the launch screen and does not mount.
    if (!nav) { this.handOverNow(launch); return; }
    const walk = nav.span() > 0;
    const done = nav.rewind();
    if (!walk) this.handOverNow(launch);
    else void done.then(() => {
      if (this.S.start !== 'launching' || this.S.overlay !== 'launch') { this.giveBackHistory(); return; }
      this.handOverNow(launch);
    });
  }

  /**
   * #356's review N2: a START that does not mount -- left by Circle on the launch screen, refused, the disc gone -- gives
   * the launcher's history back (`LauncherNav.release`), and the draw writes the page the player is on again (after the
   * walk back the address was the first launcher entry). A mount that resumes the page releases through the host too.
   */
  private giveBackHistory(): void {
    this.nav?.release();
    this.render();
  }

  private handOverNow(launch: NonNullable<Adapters['launch']>): void {
    const h = this.host;
    launch.run({ suspend: () => h.suspend?.(), resume: () => h.resume?.(), takeDown: () => h.takeDown?.() }).then((r) => {
      // INVITE-FOLLOW: a START that did not mount (cancelled, refused, the disc gone, the mount thrown) drops an invite's
      // taken mark (`../inviteHost` `markInviteTaken`); for a START with no invite there is no mark, and this is nothing.
      if (!r.ok) { clearInviteTaken(); this.giveBackHistory(); }
      if (r.ok || r.cancelled) return;
      this.S.launch.error = r.error;
      this.render();
    }, (e: unknown) => {
      clearInviteTaken();                                             // as above: no mount, no mark kept
      this.S.launch.error = `The game could not start: ${e instanceof Error ? e.message : String(e)}`;
      this.render();
    });
  }

  /** Runs an item's act (`disc`, `mic`, `resume`, `rooms`, `signin`, `signout`, `cat:<id>`, `opt:<id>`, `page:<name>`, `leaderboard`, `discord`, `github`, `todo:<what>`, `refresh-*`). */
  doAct(act: string | undefined): void {
    if (!act) return;
    this.S.accountOpen = false;
    const S = this.S;
    const A = this.A;
    const at = act.indexOf(':');
    const k = at < 0 ? act : act.slice(0, at);
    const arg = at < 0 ? '' : act.slice(at + 1);
    if (k === 'disc') this.chooseDisc();
    else if (k === 'play') this.play();                                                         // LR-23 (LR.R22)
    // LR-39 (LR.R32): the overlay's Resume game is its close -- the host's, as Circle at Home and the header's "Back to
    // game" ask it (below, `press`) -- never a launch; nothing on the page, which has no Resume.
    else if (k === 'resume') { if (S.mode === 'overlay') this.host.close?.(); }
    else if (k === 'themes') this.toggleThemes();                                               // LR-13 (LR.R16 (2))
    else if (k === 'mic') A.mic.toggle().then((on) => { this.toast(on ? 'Microphone on' : 'Microphone off'); this.render(); }, () => { this.render(); });
    else if (k === 'rooms') { S.screen = 'rooms'; if (S.rooms.kind !== 0) { S.rooms.kind = 0; S.rooms.row = 0; } }   // LR-37 (9): ALL at every open
    else if (k === 'replays') { S.screen = 'replays'; S.rp.row = 0; }
    else if (k === 'install') S.overlay = 'install';
    else if (k === 'loadout-sides') { S.screen = 'loadoutSides'; S.lo.row = 0; }
    else if (k === 'loadouts') this.openLoadouts(arg === 'terrorist' ? 'terrorist' : 'seal');   // CX-LOADOUTS
    else if (k === 'persona') {
      if (!this.links?.profiles()) this.openPersona();
    }
    else if (k === 'record') this.openRecord();
    else if (k === 'custom') this.openCustom();                                                  // CX-LOBBIES
    else if (k === 'server') { S.screen = 'server'; S.sv.row = 0; A.server.loadNews?.(); }       // CX-28
    else if (k === 'mods') { S.screen = 'mods'; S.md.row = 0; this.removeAsk = null; A.mods?.open(); }   // B206 ML-2
    else if (k === 'signin') this.openSignIn();
    else if (this.links?.act(k ?? '', arg ?? '')) { /* one of the linked profiles' own rows */ }
    else if (k === 'card-profiles') this.openPassword();
    else if (k === 'signout') { if (!this.signOutLocked()) { S.overlay = 'confirm'; S.confirmRow = 0; S.confirmKind = 'signout'; } }
    else if (k === 'cat') S.cat = Math.max(0, CATS.findIndex((c) => c.id === arg));
    else if (k === 'opt') { S.screen = 'options'; S.opt = { cat: Math.max(0, optCatIndex(optCategories(S, A), arg)), row: 0, zone: 'rows' }; }
    // RB-5: a new tab only for a user activation; a pad's press says how (`NEW_TAB_POINTER_WORDS`), never a false toast.
    else if (k === 'page') {
      if (!this.gesture()) this.legendError(NEW_TAB_POINTER_WORDS);
      else { A.server.openPage(arg); this.toast(`Opens the ${arg} page in a new tab`); }
    }
    // LATER 2047 (R550 (i)): Online's Leaderboard row. On the launcher page, the leaderboard in this tab -- a plain
    // navigation needs no user activation, so a pad's Cross does it too, with no toast. Over a running game (the overlay) a
    // same-tab navigation would unload the game: there it is the new-tab page link above, with its rule. R554 (the
    // controller: "A PLAYER NEVER LOSES A LOADED DISC TO A GLANCE AT THE LEADERBOARD"): the same while the page holds what
    // a navigation would drop (`./state` `pageHold`: an unkept disc, a picked room, a waiting invite, a share ...).
    else if (k === 'leaderboard') {
      if (S.mode === 'page' && !pageHoldsUnsaved(S, A) && A.server.openPageHere) A.server.openPageHere('Leaderboard');
      else this.doAct('page:Leaderboard');
    }
    // LATER 291: the pad's Cross. A click on the link follows the href and does not come through here. RB-45 (c): a new
    // tab only for a user activation (a key's press); a pad's says how, as `page` above. The GitHub link beside it (the
    // owner, 2026-11-12, `./communityLinks`) the same.
    else if (k === 'discord' || k === 'github') {
      if (!this.gesture()) this.legendError(NEW_TAB_POINTER_WORDS);
      else if (k === 'github') openGithub();
      else openDiscord();
    }
    else if (k === 'news') { S.overlay = 'news'; A.server.loadNews?.(); }
    else if (k === 'report') A.report?.open();                          // OVERLAY-CONSOLE: FB-1's Report, the overlay's
    // OVERLAY-CONSOLE (OT.R60 (c)): a gap with no console screen yet shows "Coming" (`./state` `homeItems`) and does
    // nothing; a locked item says its line on the legend's warn line.
    else if (k === 'todo') this.host.announce(`${arg}: coming`);
    else if (k === 'lock') this.legendError(arg);
    else if (k === 'refresh-replays') {
      // OVERLAY-CONSOLE fold 2 (the seat's run, `modernReplays.spec.ts:123`): on the list the focus stays on its replay --
      // by id once the list is back (a newer one may lead it now), its row while it is read (`./state` `normalize`).
      const kept = S.screen === 'replays' ? replayRows(A)[S.rp.row]?.id : undefined;
      A.replays.refresh().then(() => {
        const i = kept === undefined ? -1 : replayRows(A).findIndex((r) => r.id === kept);
        if (i >= 0 && S.screen === 'replays') S.rp.row = i;
        this.toast(A.replays.count() === 0 ? 'Replays refreshed. None yet.' : 'Replays refreshed.');
        this.render();
      }, () => { this.render(); });
    }
    else if (k === 'refresh-server') A.server.refresh().then(() => {
      const st = A.server.status();
      if (st.alert) this.legendError(st.line); else this.toast('Server status refreshed');
      this.render();
    }, () => { this.render(); });
  }

  /**
   * LR-23 (LR.R22, the owner: "Start game, gone"; the mockup's `playPressed`, S2 Launcher v2.dc.html line 590: launch when
   * the disc and the controller are in, else open the check): Play's Cross is START when Play is ready (`playNeed` null:
   * the existing hand-over, its confirm cue START's arming's, `./sounds` `cueFor`); otherwise it opens the check that is
   * not -- the disc's chooser (the legend chip's act, the active source's: CX-16), or Settings > System Settings >
   * Controller (the Controller step's act) -- and a disc still read says so on the warn line, as START does. The legend's
   * Cross names what it does (`./render/legend`, `PLAY_NEED_WORDS`). LR-13's "Before you deploy" panel it opened is gone.
   * LR-36 (LR.R30, the owner, 2026-10-28: "pressing PLAY SOCOM 2 while controller is not connected was meant to bring up
   * the right aligned pre-launch UI that the mockup contained, not take them directly to controller setttings"): with the
   * disc in and no controller, Play's Cross opens the mockup's "Before you deploy" panel (`openCheck`) on its controller
   * check -- was (LR-31, LR.R25): Settings > System Settings > Controller, now the panel's "Controller settings" link.
   * The LR-36 fold (the dispatcher, 2026-10-28, following the mockup's `playPressed` / `openCheck`; LR.R30 amended): every
   * need opens it -- the disc out, refused or still read too, the cursor on the disc row, whose Cross (a click, a tap, a
   * key) opens the chooser in the press's own event. Was (LR-23, LR.R30 (b)): the disc's chooser at once, the reading's
   * line on the warn line.
   */
  play(): void {
    if (playNeed(this.S, this.A) === null) { this.start(); return; }
    if (this.holdStart(() => { this.play(); })) return;
    this.openCheck();
  }

  /**
   * LR-36 (LR.R30; the mockup's `openCheck()`, S2 Launcher v2.dc.html): Play's "Before you deploy" panel over the launcher
   * page's Home, the cursor on the first check not ready (`launchCheckStart`), the cursor's one move to Deploy not yet
   * made (`autoF`, `../state` `normalize`). Its cue LR-13's for Play's panel opened, `confirm`. A browser adaptation.
   */
  openCheck(): void {
    const S = this.S;
    if (S.mode === 'overlay') return;                                 // OVERLAY-CONSOLE: no Play over a game page
    S.src.open = false;
    S.thm.open = false;
    S.chk = { open: true, row: launchCheckStart(this.A), auto: false };
    this.cue('confirm');
    this.host.announce(launchCheckTitle(S, this.A));
  }

  /** LR-36: the panel shut (Circle, its crumb's Back), the focus back on Play, LR-13's cue for out of Play's panel (`back`). */
  closeCheck(): void {
    if (!this.S.chk.open) return;
    this.S.chk.open = false;
    this.cue('back');
  }

  /**
   * LR-36: Cross on the panel's row `row` (the mockup's `checkActivate`): the disc check opens the active source's chooser
   * (the Disc step's act; its reading says so) when the press is a user gesture (`gesture`: a click, a tap, a key) -- a
   * gamepad press is none, so the browser would refuse the chooser: LR-25's line says to use the pointer (the LR-36 fold,
   * as `pickSource`'s pad press); the controller check says what it sees -- the browser reports a pad only
   * once a button on it is pressed, so its "scan" is that line (the mockup's Scan / Identify have no browser equivalent);
   * Deploy launches when Play is ready, else only says why (LR.R30, the dispatcher's reading: no keyboard deploy, LR.R25's
   * gate stands); "Controller settings" goes where LR-31 went, Settings > System Settings > Controller.
   */
  checkAct(row: number, gesture = true): void {
    const S = this.S;
    const A = this.A;
    if (row === LAUNCH_DISC_ROW) {
      if (this.discTaken()) this.legendError('Your disc is still being read.');
      else if (!gesture) this.legendError(POINTER_CHOOSER_WORDS);
      else this.chooseDisc();
    } else if (row === LAUNCH_PAD_ROW) {
      if (inputReady(A)) this.toast(A.controls?.line() ?? 'Controller connected');
      else this.legendError('Press any button on your controller.');
    } else if (row === LAUNCH_DEPLOY_ROW) {
      const need = playNeed(S, A);
      if (need === null) { S.chk.open = false; this.start(); return; }
      this.legendError(need === 'reading' || need === 'checking' ? `${DEPLOY_NEED_LINES[need]}.` : need === 'disc' ? 'Disc required' : A.controls?.reason() ?? 'Connect a controller to start.');
    } else if (row === LAUNCH_SKIP_ROW) {
      setSkipMenu(!skipMenuOn());                                     // SKIP-MENU (LR.R33): flipped and saved, the panel stays
      S.opt.flip = SKIP_MENU_ROW;                                     // the review fold (1): the knob's motion, as LR-13's toggles
      this.toggled();
    } else if (row === LAUNCH_PADSET_ROW) {
      S.chk.open = false;
      this.doAct('opt:controller');
    } else if (row === LAUNCH_SEND_ROW) this.openSendArea();   // DSH-10 (DSH.R17)
    else if (row === LAUNCH_SHARE_ROW) this.openShare();   // DSH-5 (DSH.R12)
  }

  /** LR-36: the panel holds the pad -- Up / Down walk its rows (the ends kept), Cross does the row, Circle shuts it; nothing behind it moves. */
  private pressCheck(b: Button): void {
    const c = this.S.chk;
    if (c.send) { this.pressSend(b); return; }                      // DSH-10: the send area holds the pad
    // DSH-5: the share's area holds the pad -- Cross its Try again after a failure (RB-26: Ask again after a host's No),
    // Circle back to the rows.
    if (c.share) {
      const phase = this.A.discShare?.receiver().phase;
      if (b === 'circle') this.closeShare();
      else if (b === 'cross' && (phase === 'failed' || phase === 'declined')) { this.A.discShare!.request(); this.cue('confirm'); }
      return;
    }
    if (b === 'up') c.row = Math.max(0, c.row - 1);
    else if (b === 'down') c.row = Math.min(launchCheckRows(this.A) - 1, c.row + 1);
    else if ((b === 'left' || b === 'right') && c.row === LAUNCH_DISC_ROW) this.stepCheckSource(b === 'right' ? 1 : -1);
    else if (b === 'cross') this.checkAct(c.row, this.S.input === 'pointer' || this.keyGesture);   // as `pickSource`'s Cross (LR-25)
    else if (b === 'circle') this.closeCheck();
  }

  /**
   * Setup onboarding (Trello ZjCZXTTW, the playtest of 2026-11-01): Left / Right on the launch check's Disc row step its
   * source (CX-16's two, the ends kept) -- the switch alone, no chooser: a pad press is no user gesture, and an arrow key
   * opening a picker would surprise; Cross on the row then opens the new source's (`checkAct`). Nothing is closed (as
   * `pickSource`). A browser adaptation.
   */
  private stepCheckSource(d: 1 | -1): void {
    const A = this.A;
    if (!A.disc.setSource || !deployChecks(this.S, A)[0]?.source) return;
    const at = Math.max(0, DISC_SOURCES.findIndex((o) => o.id === discSource(A)));
    const o = DISC_SOURCES[Math.max(0, Math.min(DISC_SOURCES.length - 1, at + d))]!;
    if (o.id === discSource(A)) return;
    A.disc.setSource(o.id);
    this.cue('confirm');                                              // LR-37 (2): a pick, as the source menu's
    this.host.announce(`Disc source: ${o.label}`);
  }

  /**
   * LR-13 (LR.R16 (2)): Settings' theme drop-up -- opens on the current theme (the pop-up's cue, `open`), or closes (`close`).
   */
  toggleThemes(): void {
    const t = this.S.thm;
    if (t.open) { t.open = false; this.cue('close'); return; }
    const picks = themePicks(this.A);
    if (!picks.length) return;
    t.open = true;
    t.row = Math.max(0, picks.findIndex((r) => r.pick?.picked));
    this.cue('open');
  }

  /** LR-13: the drop-up's theme `i` applied at once (the options adapter's pick, saved in this browser); the drop-up closes. */
  pickTheme(i: number): void {
    const r = themePicks(this.A)[i];
    this.S.thm.open = false;
    if (!r) return;
    this.cue('confirm');
    this.A.options.action(r.id).then((t) => { if (t) this.toast(t); this.render(); }, () => { this.render(); });
  }

  /**
   * LR-13 (LR.R16 (3), CX.R19): a cue said where an act makes it, and no other for this press. Each is the disc's own
   * (`./sounds` UI_CUE_SOURCE, research 122 R122.7: the menu init's `uisounds.rdr` code cues, rendered from the HUDUI
   * bank off the player's disc): `confirm` SELECTION (`.METAL`) -- Play's panel opened, a theme picked; `back` and
   * `close` BACK (`.BACK`) -- out of Play's panel, the drop-up shut; `open` `PopUpDialog`'s `.METAL` -- the drop-up
   * opened. A browser adaptation: nothing synthesized, no new file read; silent until a disc is in.
   */
  private cue(c: UiCue): void {
    this.A.cue?.play?.(c);
    this.cued = true;
    this.hoverFrom = null;
  }

  roomPick(): void {
    const S = this.S;
    // LR-37 (9): a custom match's row in the merged list keeps its own screen's Cross, JOIN (locked over a game page).
    const c = browseRows(S, this.A)[S.rooms.row];
    if (c?.kind === 'custom') {
      if (overGame(S)) { this.legendError(OVERLAY_LOCK_WORDS.join); return; }
      this.A.custom?.join(c.id);
      return;
    }
    const r = visibleRooms(S, this.A)[S.rooms.row];
    // CX-LOBBIES: a briefing room's row opens its detail, a game's its players -- read only in the overlay too.
    if (r?.kind && this.A.session.signedIn()) {
      if (r.kind === 'room') this.openRoom(r.id); else this.openGame(r.id, 'rooms');
      return;
    }
    if (S.mode === 'overlay') return;                                 // OVERLAY-CONSOLE: the rooms read only, no launch target
    if (!r) return;
    if (!this.A.session.signedIn()) { this.openSignIn(); return; }
    if (roomFull(r)) { this.toast(`Room ${r.name} is full`); return; }
    S.rooms.selected = S.rooms.selected === r.id ? null : r.id;
    this.A.rooms.select?.(S.rooms.selected);
    this.host.announce(S.rooms.selected != null ? `Launch target: room ${r.name}` : 'Launch target cleared');
  }

  /** LR-37 (9): Browse rooms' ALL / CLASSIC / CUSTOM, `k` clamped; a change puts the focus on the list's first row. */
  roomKind(k: number): void {
    const S = this.S;
    const to = Math.max(0, Math.min(BROWSE_KINDS.length - 1, k));
    if (to === S.rooms.kind || !Number.isInteger(to)) return;
    S.rooms.kind = to;
    S.rooms.row = 0;
    forgetFocus(S, 'rooms');
  }

  /* ---------- CX-16: the disc source dropdown beside Home's Disc action ---------- */

  /** Opens the dropdown on the active source's option, or closes it. */
  toggleSource(): void {
    const src = this.S.src;
    if (overGame(this.S)) { src.open = false; return; }             // OVERLAY-CONSOLE: the disc's source is the game's
    // LR-37 (2; the owner: "Re-add the menu sounds ... across the whole launcher UI"): the menu's open and close are the
    // theme drop-up's cues (CX-51 had kept them silent).
    if (src.open) { src.open = false; this.cue('close'); return; }
    src.open = true;
    src.row = Math.max(0, DISC_SOURCES.findIndex((o) => o.id === discSource(this.A)));
    this.cue('open');
  }

  /** LR-37 (2): the source menu shut from outside it (a click elsewhere), its close cue; nothing when it was shut. */
  closeSource(): void {
    if (!this.S.src.open) return;
    this.S.src.open = false;
    this.cue('close');
    this.render();
  }

  /**
   * Makes option `i` the active source and closes the dropdown, the focus back on the Disc action. Nothing is closed:
   * the disc open now stays until a new one is chosen. Over a game's overlay nothing is opened either (the Disc action's
   * Cross then opens the new source's chooser); on the launcher page (LR-24) the new source's chooser opens.
   */
  pickSource(i: number, gesture = true): void {
    const o = DISC_SOURCES[i];
    this.S.src.open = false;
    if (!o || !this.A.disc.setSource || overGame(this.S)) return;
    this.A.disc.setSource(o.id);
    this.cue('confirm');                                              // LR-37 (2): a pick, as the theme drop-up's
    this.host.announce(`Disc source: ${o.label}`);
    // LR-24 (LR.R23 (b)): on the launcher page the menu is the disc mark's, its one control (no chip to press after it):
    // the source chosen, its chooser opens, in the press's own event (`chooseDisc`). Over a game page's overlay (its
    // Disc item's cog) CX-16's switch opens nothing.
    // LR-25 (the LR-24 review's F1): a gamepad press is no user gesture -- a browser refuses its chooser then -- so the
    // source is switched and the legend says how to open it; a click, a tap and a key are gestures.
    if (this.S.mode !== 'overlay') {
      if (gesture) this.chooseDisc();
      else this.legendError(`Disc source set. ${POINTER_CHOOSER_WORDS}`);
    }
  }

  /** LR-25 (LR.R23 (e)): true while a keyboard key's press runs (`./input`) -- a key is a user gesture, a gamepad button is not. */
  keyGesture = false;

  /** RB-5: whether the press now is a user activation -- the pointer's (a click, a tap) or a key's -- as LR-25's Cross asks. */
  private gesture(): boolean { return this.S.input === 'pointer' || this.keyGesture; }

  /** RB-5: the MODS pack Square asked to remove (its first press); the next press on the screen removes it or forgets it. */
  private removeAsk: string | null = null;

  /**
   * LR-25 (LR.R23 (e); the mockup's `openCheck()` and `jumpTo('set', 'game', 'sys-voice')`, S2 Launcher v2.dc.html lines
   * 1066-1068): Settings on a category and, where one is named, a row. The first of `rowIds` found in a category, else the
   * category `catId` at its first row.
   */
  private openSettings(catId: string, rowIds: readonly string[] = []): void {
    const S = this.S;
    const cats = optCategories(S, this.A);
    let cat = -1; let row = 0;
    for (const id of rowIds) {
      cat = cats.findIndex((c) => c.rows.some((r) => r.id === id));
      if (cat >= 0) { row = cats[cat]!.rows.findIndex((r) => r.id === id); break; }
    }
    if (cat < 0) cat = Math.max(0, optCatIndex(cats, catId));   // LUI-5: a tab id from before the rail, the tab it moved to
    S.accountOpen = false;
    S.screen = 'options';
    S.opt = { cat, row, zone: 'rows' };
  }

  /* ---------- Search (slice 2: the live lobby's name query; Triangle in a list, "Controller UI" 2) ---------- */

  openSearch(): void {
    this.S.overlay = 'search';
    this.S.q = { text: this.S.rooms.query, kr: 1, kc: 0, shift: false, typing: false };
  }

  qType(ch: string): void {
    const q = this.S.q;
    if (q.text.length < SEARCH_TEXT_MAX) q.text += q.shift || this.S.shiftHeld === true ? ch.toUpperCase() : ch;
  }

  applySearch(): void {
    this.S.rooms.query = this.S.q.text.trim();
    this.S.rooms.row = 0;
    this.S.overlay = null;
  }

  qKey(r: number, c: number): void {
    const q = this.S.q;
    if (r < 4) { const ch = OSK_ROWS[r]?.[c]; if (ch) this.qType(ch); }
    else if (c === 0) q.shift = !q.shift;
    else if (c === 1) this.qType(' ');
    else if (c === 2) q.text = q.text.slice(0, -1);
    else this.applySearch();
  }

  /** LUI-9: the room filter stepped (wrapping) from Search and filter, the focus to the list's first row. */
  private stepFilter(d: -1 | 1): void {
    const nf = this.A.rooms.filters().length;
    if (!nf) return;
    this.S.rooms.filter = (this.S.rooms.filter + nf + d) % nf;
    this.S.rooms.row = 0;
  }

  pressSearch(b: Button): void {
    const q = this.S.q;
    if (b === 'circle') this.S.overlay = null;
    else if (b === 'square') q.text = q.text.slice(0, -1);
    else if (b === 'triangle') this.qType(' ');
    else if (b === 'l2') q.shift = !q.shift;
    else if (b === 'r2') this.applySearch();
    else if (b === 'l1' || b === 'r1') this.stepFilter(b === 'l1' ? -1 : 1);   // LUI-9: the room filter, under Triangle
    else if (b === 'cross') this.qKey(q.kr, q.kc);
    else oskStep(q, b);                                   // OPTIONS is not read on a text field
    this.render();
  }

  private optRow() { return optRowsNow(this.S, this.A)[this.S.opt.row]; }

  /** OVERLAY-CONSOLE: sign out waits while the game holds the account or a round runs; its line said on the warn line. */
  private signOutLocked(): boolean {
    const lock = sessionLock(this.S);
    if (lock) this.legendError(lock === 'game' ? OVERLAY_LOCK_WORDS.signOutGame : OVERLAY_LOCK_WORDS.signOutRound);
    return lock !== null;
  }

  private locked(row: { needsSignIn?: boolean; locked?: string }): boolean {
    return (!!row.needsSignIn && !this.A.session.signedIn()) || !!row.locked;
  }

  optStep(d: number, exact = false): void {
    const row = this.optRow();
    if (!canChangeRow(row, this.A.session.signedIn())) return;
    const n = row.values.length;
    const had = this.A.options.value(row.id);
    if (!exact && this.A.options.step && (d === -1 || d === 1)) this.A.options.step(row.id, d < 0 ? -1 : 1);   // CX-23: the adapter steps from what it holds
    else this.A.options.set(row.id, Math.max(0, Math.min(n - 1, this.A.options.value(row.id) + d)));
    if (this.A.options.value(row.id) !== had) {
      this.toggled();
      if (isToggleRow(row)) this.S.opt.flip = row.id;                    // LR-13 (review F4): the knob's motion plays on a flip only
    }
    const said = this.A.options.takeToast?.();                           // SEP-SHOW: what the change has to say
    if (said) this.toast(said);
    if (row.id === 'uiscale') this.host.fit();
  }

  /**
   * LR-38 (5) (the owner, 2026-10-29: "Sliders should work with tap"; the mockup's slider sets the value at the point of its
   * track, its `onTrack`): a tap or a drag on a Settings slider's track (`./input`) at `frac` (0 its left end, 1 its right)
   * focuses the row and sets the nearest absolute value -- cued and saved as a pad step is; nothing changes on a row
   * that cannot change (signed out, locked) or at the value it holds. Answers whether it was a slider screen's row. A browser
   * adaptation: the launcher's pointer and touch, nothing of the game.
   */
  optSlide(i: number, frac: number): boolean {
    const S = this.S;
    if (S.screen !== 'options' || S.overlay || !(i >= 0)) return false;
    S.opt.zone = 'rows';
    S.opt.row = i;
    const row = this.optRow();
    if (row && canChangeRow(row, this.A.session.signedIn()) && row.values.length > 1) {
      const to = Math.round(Math.max(0, Math.min(1, frac)) * (row.values.length - 1));
      const d = to - this.A.options.value(row.id);
      if (d !== 0) this.optStep(d, true); // pointer coordinates are absolute, never the controller's larger step
    }
    this.render();
    return true;
  }

  /** LR-13 (LR.R16 (1), (6)): Cross or a click on a toggle row flips it (Off to On, On to Off), the setting cue said. */
  optFlip(): void {
    const row = this.optRow();
    if (!canChangeRow(row, this.A.session.signedIn()) || !isToggleRow(row)) return;
    const at = this.A.options.value(row.id);
    const to = row.values.indexOf(row.values[at] === 'On' ? 'Off' : 'On');
    this.optStep(to - at);
  }

  optAction(): void {
    const row = this.optRow();
    if (!row) return;
    if (isToggleRow(row)) { this.optFlip(); return; }                    // LR-13: a toggle's click
    if (row.needsSignIn && !this.A.session.signedIn()) { this.openSignIn(); return; }
    if (row.locked) { if (this.S.mode === 'overlay') this.legendError(row.locked); return; }
    if (row.id === MOBILE_LAYOUT_ROW) { this.host.editMobileLayout?.(); return; }
    if (row.id === MODS_LINK_ROW) { this.doAct('mods'); this.render(); return; }   // WM-PACKS-SETTING: the launcher's own open of MODS
    // LR-13 (LR.R16 (2)): Appearance's "Theme & background" pushes its panel, on its first pick.
    // LATER 1795: System's Export settings and Import settings push theirs alike, each started afresh (`opened`).
    const push = panelOfLinkRow(row.id);
    if (push && this.A.options.panel?.(push)) { this.A.options.opened?.(push); this.S.opt.panel = push; this.S.opt.row = 0; this.cue('confirm'); return; }   // LR-37 (2): a push
    // CX-14: the Button mapping row pushes the console's own mapping screen (the options adapter's action otherwise).
    if (row.id === REMAP_ROW && this.A.remap) { this.openRemap(); return; }
    if (row.id === 'signout') { this.S.overlay = 'confirm'; this.S.confirmRow = 0; this.S.confirmKind = 'signout'; return; }
    // DX-3: the kept disc is deleted only after the console's confirm (No first and focused).
    if (row.id === KEPT_DISC_ROW) { this.S.overlay = 'confirm'; this.S.confirmRow = 0; this.S.confirmKind = 'kept'; return; }
    // PWA-6: the dialog's button is the click. A pad's Cross on the row must not call prompt().
    if (row.id === INSTALL_APP_ROW) { this.S.overlay = 'install'; return; }
    // DSH-4: "Send game files to another device" opens the sender's dialog in its code entry.
    if (row.id === SHARE_SEND_ROW) { this.openSender(); return; }
    // Lane X2 (a browser adaptation): System's Xbox host rows open their address in a new tab, as the Discord link (RB-45
    // (c)): a new tab only for a user activation; a pad's press shows the address for a PC (`xboxHostPadWords`).
    if ((row.id === XBOX_HOST_GUIDE_ROW || row.id === XBOX_HOST_DOWNLOAD_ROW) && row.opens) {
      if (!this.gesture()) this.legendError(xboxHostPadWords(row.id, row.opens));
      else openNewTab(row.opens);
      return;
    }
    // CROSSHAIR-COLOUR: a typed row (the options adapter's `typed`: Display's Custom colour) opens the console's text field on its text.
    const typed = this.A.options.typed?.text(row.id) ?? null;
    if (typed !== null) { this.openField({ kind: 'option', row: row.id }, typed); return; }
    this.A.options.action(row.id).then((t) => { if (t) this.toast(t); this.render(); }, () => { this.render(); });
  }

  siType(ch: string): void {
    const si = this.S.si;
    if (si.busy) return;
    si.error = '';
    const c = si.shift || this.S.shiftHeld === true ? ch.toUpperCase() : ch;   // OSK-SHIFT: or the physical Shift held
    const cap = this.limits();
    if (si.target === 'name') { if (si.name.length < cap.name) si.name += c; }
    else if (si.text.length < cap.password) si.text += c;
  }

  /** Delete: the focused field's last character. */
  siDelete(): void {
    const si = this.S.si;
    if (si.target === 'name') si.name = si.name.slice(0, -1);
    else si.text = si.text.slice(0, -1);
  }

  /** Clips the fields to the session's caps (a field typed natively, a password manager's fill). */
  siClip(): void {
    const si = this.S.si;
    const cap = this.limits();
    si.name = si.name.slice(0, cap.name);
    si.text = si.text.slice(0, cap.password);
  }

  /** Never carry a credential or refusal to a different card identity. */
  selectSignInProfile(index: number): void {
    const si = this.S.si;
    if (this.S.overlay !== 'signin' || si.busy) return;
    const next = Math.max(0, Math.min(this.another(), index));
    if (next !== si.persona) { si.text = ''; si.error = ''; }
    si.zone = 'personas';
    si.persona = next;
    si.target = next >= this.another() && this.A.data !== 'sample' ? 'name' : 'password';
  }

  // Browser Back can close a sheet while switching profiles or reading its policies.
  // End only that attempt, including the server login waiting behind an unseen notice.
  private signing?: object;
  private cancelSignIn(): void {
    if (this.S.si.checking) this.S.si = this.freshSignIn();
    if (!this.signing) return;
    this.signing = undefined;
    // Forward may reopen this form before a late reply. Give the next attempt a fresh identity.
    this.S.si.text = '';
    this.S.si = { ...this.S.si, busy: false };
    void this.A.session.signOut();
  }

  private async requestSignIn(switching: boolean, login: () => ReturnType<Adapters['session']['signIn']>,
    active: () => boolean) {
    const attempt = this.signing = {};
    const cancelled = { ok: false as const, error: 'Sign-in cancelled.' };
    try {
      if (switching) await this.A.session.signOut();
      if (this.signing !== attempt || !active()) return cancelled;
      const result = await login();
      if (this.signing === attempt && !active()) this.cancelSignIn();
      return this.signing === attempt ? result : cancelled;
    } finally {
      if (this.signing === attempt) this.signing = undefined;
    }
  }

  siSubmit(): void {
    if (this.S.si.busy || waysOf(this.A)?.passwordsOff) return;
    const si = this.S.si;
    if (this.links?.submitCard()) return;
    const names = cardNames(this.A, this.S.si);
    const another = si.persona >= names.length;
    if (another && this.A.data === 'sample') { si.error = 'Only ' + this.A.card.persona() + ' is on this memory card in the prototype.'; return; }
    // Add new: Done on the name field moves on to the password (the keyboard's Done is named NEXT there).
    if (another && si.target === 'name') { si.target = 'password'; si.error = ''; return; }
    const persona = another ? si.name : names[si.persona] ?? '';
    if (!si.text) { si.error = 'Enter the password for ' + (persona || 'the persona') + '.'; return; }
    si.busy = true;
    this.render();
    const signIn = () => si.slot && si.slot !== this.A.card.slot()
      ? this.A.session.signIn(persona, si.text, false, true)
      : this.A.session.signIn(persona, si.text, this.remembering());
    // As with a switch of linked profiles, only the active game session ends. Keep their own sign-in.
    const switching = !!this.A.linked?.enabled && this.A.session.signedIn() && !sessionLock(this.S);
    const current = () => this.S.overlay === 'signin' && this.S.si === si && si.busy;
    this.requestSignIn(switching, signIn, current).then((res) => {
      if (!current()) return;
      if (res.ok && res.note) this.toast(res.note);                    // PERSONA-PERSIST (a), fold A: not remembered, and why
      if (res.ok && res.next === 'agreement') this.openAgreement();
      else if (res.ok) {
        this.S.overlay = null;
        // The review's F1: fold A's note (not remembered, and why) is kept beside the agreement's line, not overwritten.
        const said = signedInWords(this.A.session.persona(), res.accepted);
        this.toast(res.note ? `${said}. ${res.note}` : said);
        this.links?.offer();
      } else {
        si.busy = false;
        si.error = res.error;
      }
      this.render();
    }, () => { if (current()) { si.busy = false; si.error = 'Sign-in failed. Try again.'; this.render(); } });
  }

  siKey(r: number, c: number): void {
    const si = this.S.si;
    if (r < 4) { const ch = OSK_ROWS[r]?.[c]; if (ch) this.siType(ch); }
    else if (c === 0) si.shift = !si.shift;
    else if (c === 1) this.siType(' ');
    else if (c === 2) this.siDelete();
    else this.siSubmit();
  }

  /** The USER AGREEMENT after a login (slice 2; the original's `dlgUsagePolicy`): Accept focused, its text asked. */
  private openAgreement(): void {
    const ag = this.A.session.agreement;
    const pending = ag?.privacy?.pending?.();
    if (pending) this.openNotice(pending);
    else {
      this.S.overlay = 'agreement';
      this.S.ag = { row: 0, scroll: 0, text: ag?.waiting ?? '' };
    }
    this.loadAgreement();
  }

  private loadAgreement(): void {
    const form = this.S.ag, ag = this.A.session.agreement;
    if (!ag || form.usage === 'Loading') return;
    form.usage = 'Loading';
    form.text = ag.waiting;
    void ag.text().catch(() => null).then(text => {
      if (form !== this.S.ag) return;
      form.text = text || 'The user agreement could not be loaded. Please try again.';
      form.usage = text ? undefined : 'Retry';
      this.render();
    });
  }

  /** A game login already has its own agreement. Continue returns to it without accepting anything. */
  gamePrivacy(read: PrivacyNotice | null, current: () => boolean, continued: () => void): void {
    this.openNotice(read, () => { continued(); return true; }, current);
    this.render();
  }

  private notice?: { read: PrivacyNotice | null; choose?: () => boolean; current?: () => boolean; verify?: () => Promise<boolean> };
  private openNotice(read: PrivacyNotice | null, choose?: () => boolean, current?: () => boolean, verify?: () => Promise<boolean>): void {
    this.notice = { read, choose, current, verify };
    this.S.overlay = 'agreement';
    const privacy = this.A.session.agreement?.privacy;
    this.S.ag = { row: 0, scroll: 0, text: this.A.session.agreement?.waiting ?? '', view: 'privacy',
      privacy: read ? read.text ?? privacy?.unavailable : privacy?.waiting, notice: !read ? 'Loading' : read.text ? 'Continue' : 'Retry' };
  }

  private noticeAction(back: boolean): void {
    const { S, A } = this;
    const active = this.notice;
    if (!active || !S.ag.notice || S.overlay !== 'agreement') return;
    const { read, choose } = active;
    if (back || active.current?.() === false) {
      // The game's agreement stays covered while the login is being cancelled.
      if (active.current) { this.host.close?.(); return; }
      this.notice = undefined;
      S.overlay = null;
      if (choose) this.host.close?.();
      else void A.session.signOut();
    } else if (!read) return;
    else if (S.ag.notice === 'Retry') {
      S.ag.notice = 'Loading';
      S.ag.privacy = A.session.agreement?.privacy?.waiting;
      const form = S.ag;
      void read.retry().then(text => {
        if (this.notice !== active || S.ag !== form || S.overlay !== 'agreement' || active.current?.() === false) return;
        read.text = text;
        form.notice = text ? 'Continue' : 'Retry';
        form.privacy = text ?? A.session.agreement?.privacy?.unavailable;
        this.render();
      });
    } else if (S.ag.notice === 'Continue') {
      if (active.verify) {
        const form = S.ag;
        form.notice = 'Loading';
        void active.verify().then(valid => {
          if (this.notice !== active || S.ag !== form || S.overlay !== 'agreement') return;
          if (!valid) {
            this.notice = undefined;
            S.overlay = null;
            if (S.page?.onlinePicker?.()) this.links?.open();
            this.toast('Could not confirm this profile. Choose it again.');
          } else {
            active.verify = undefined;
            form.notice = 'Continue';
            this.noticeAction(false);
          }
          this.render();
        });
        return;
      }
      this.notice = undefined;
      read.viewed();
      if (choose) {
        S.overlay = null;
        if (choose()) this.host.close?.();
        else this.toast('Return to the ONLINE login screen to choose a profile.');
      } else if (A.session.signedIn()) {
        S.overlay = null;
        this.toast(signedInWords(A.session.persona()));
        this.links?.offer();
      } else {
        delete S.ag.notice;
        S.ag.view = 'agreement';
        S.ag.scroll = 0;
      }
    }
  }

  /** R681: the agreement's box shows the privacy notice (asked once a dialog), or the agreement again. */
  togglePrivacy(): void {
    const S = this.S, pv = this.A.session.agreement?.privacy;
    if (!pv || S.overlay !== 'agreement') return;
    if (S.ag.notice) { this.noticeAction(false); return; }
    if (S.ag.view === 'privacy') { S.ag.view = 'agreement'; S.ag.scroll = 0; return; }
    S.ag.view = 'privacy'; S.ag.scroll = 0;
    if (S.ag.privacy === undefined) {
      S.ag.privacy = pv.waiting;
      pv.text().then((t) => { this.S.ag.privacy = t; this.render(); }, () => { this.render(); });
    }
  }

  private askDecline(): void { this.S.overlay = 'confirm'; this.S.confirmRow = 0; this.S.confirmKind = 'decline'; }

  /* ---------- CX-15 (RV-12): the replay viewer over the page ---------- */

  /**
   * Watch on the replays list's focused row (the disc ready): the Replays section's own viewer opened over the console
   * page (`./adapters/replays` `watch`; CX.R2: no navigation, the game's flow untouched). The state says so before the
   * mount, so a render the mount causes leaves the focus in the viewer.
   */
  watch(): void {
    const S = this.S;
    const row = replayRows(this.A)[S.rp.row];
    // The RV-12 review: not while START arms or launches (its timer would lay the launch screen over the viewer).
    if (!row || !this.A.replays.watch || S.start !== 'idle') return;
    S.overlay = 'viewer';
    S.rp.watching = row.id;
    const w = this.A.replays.watch(row.id, () => { this.closeViewer(); this.render(); });
    if (!w) { S.overlay = null; S.rp.watching = null; }
  }

  /**
   * RV-4 on the release path (the sprint 39 close, rounds 1-2): the page after the replays list's rows, while the server
   * has one (the view's `more`) and it is not being read -- or, failed, asked again -- with the focus on the last row,
   * where it stays. The down press on the last row and a click on the list's end line (`data-act="replays-more"`,
   * CX.R6's touch and mouse) both come here. Answers whether it asked.
   */
  replaysMore(): boolean {
    const n = replayRows(this.A).length;
    const v = this.A.replays.view?.();
    if (n === 0 || v?.kind !== 'ok' || !v.more || v.more.kind === 'loading' || !this.A.replays.more) return false;
    this.S.rp.row = n - 1;
    void this.A.replays.more();
    return true;
  }

  /** Close: the viewer taken away, the replays list again with the focus on the row it was opened from. */
  closeViewer(): void {
    const S = this.S;
    const id = S.rp.watching;
    S.overlay = null;
    S.rp.watching = null;
    this.A.replays.watching?.()?.close();
    S.screen = 'replays';
    const i = replayRows(this.A).findIndex((r) => r.id === id);
    if (i >= 0) S.rp.row = i;
  }

  /**
   * What the viewer follows of the page, as the Replays section's does (`../modern/replays/view`): the disc taken out
   * locks it, put back returns to the list; a sign-out closes it (the list is the account's); a viewer gone closes.
   */
  private syncViewer(): void {
    if (this.S.overlay !== 'viewer') return;
    const w = this.A.replays.watching?.() ?? null;
    // OVERLAY-CONSOLE (MU2-12's rule): a round beginning under the overlay closes the viewer to the list (the round keeps
    // the disc readers).
    if (!w || !this.A.session.signedIn() || roundRunning(this.S)) { this.closeViewer(); return; }
    const ready = this.A.disc.state() === 'ready';
    if (!ready && !w.locked()) w.lock();
    else if (ready && w.locked()) this.closeViewer();
  }

  /*
   * LUI-17 (RB.R9; the launcher submenus plan, `docs/plans/2026-12-09-launcher-submenus.md`, "The replay pad map"; a
   * browser adaptation with no original): the pad map on the launcher's Watch. The presses the poll hands `press` (L1 / R1
   * with the console's own repeat, so a held shoulder pages; L2 / R2; OPTIONS) go to the viewer's handle here;
   * L3 (no console button) is read off the pad each frame (`viewerFrame`, from `remapFrame`).
   */
  private vL3 = false;

  /** The pads the console reads (its adapter's, else the browser's), for the viewer's frame; none on a failure. */
  private rawPads(): readonly PadLike[] {
    try {
      if (this.A.pad.read) return this.A.pad.read();
      const nav = globalThis.navigator as (Navigator & { getGamepads?: () => (Gamepad | null)[] }) | undefined;
      return nav?.getGamepads ? Array.from(nav.getGamepads()).filter((p): p is Gamepad => !!p) : [];
    } catch { return []; }
  }

  /** L3 has no console button. START goes through the ordinary OPTIONS press. */
  private viewerFrame(): void {
    if (this.S.overlay !== 'viewer') { this.vL3 = false; return; }
    const pads = this.rawPads();
    const on = (i: number): boolean => pads.some((p) => {
      const b = p.buttons[i];
      return b !== undefined && (typeof b === 'number' ? b > 0.5 : b.pressed || b.value > 0.5);
    });
    const l3 = on(PAD_L3);
    const l3Press = l3 && !this.vL3;
    this.vL3 = l3;
    const w = this.A.replays.watching?.() ?? null;
    if (!hasViewerPad(w)) return;
    w.sampleSelect?.(on(PAD_SELECT));
    if (l3Press && !on(PAD_START) && !w.menuOpen()) { w.pad('next-kill'); this.render(); }
  }

  /** The prototype's states panel (sample adapters only): flip the disc, the sign-in or the pad. */
  flipState(i: number): void {
    this.A.states?.flip(i);
    if (i === 1 && !this.A.session.signedIn()) this.S.rooms.selected = null;
    this.render();
  }

  /** DX-3: the confirm's Yes on "Delete the kept disc": the options adapter's action, its outcome a toast or the warn line. */
  private forgetKept(): void {
    this.A.options.action(KEPT_DISC_ROW).then((t) => { if (t) this.toast(t); this.render(); }, (e: unknown) => {
      this.legendError(`Downloaded content could not be removed: ${e instanceof Error ? e.message : String(e)}`);
      this.render();
    });
  }

  /** Signs out; `forget` (OT.R61 (b)): "Forget this device" -- the remember cookie dropped, the card's SAVE PASSWORD NO. */
  private signOutNow(forget = false): void {
    this.S.rooms.selected = null;
    this.A.rooms.select?.(null);
    const name = this.A.session.persona();
    Promise.all([this.A.session.signOut(forget), this.A.linked?.logout()]).then(() => {
      this.toast(forget ? 'Signed out. This browser no longer remembers you' : 'Signed out');
      this.restSignedOut(forget ? null : name); this.render();
    }, () => { this.toast('Sign-out incomplete. Retry from the account menu.'); this.render(); });
  }

  /**
   * LR-12 (LR-1's `./render/signedOut`): after a sign-out from the launcher page -- not over a game, whose overlay keeps
   * its own flow -- the Signed out resting screen, as the persona signed out of (none with "forget this device"), when the
   * session is signed out and no other dialog has opened meanwhile. Its Cross is the sign-in with that persona chosen (the
   * quick sign-in is the load's, once: `./adapters/session` `quick`); its Circle closes it (`pressNow`).
   */
  private restSignedOut(name: string | null): void {
    const S = this.S;
    if (S.mode !== 'page' || S.overlay !== null || this.A.session.signedIn()) return;
    S.overlay = 'signedout';
    S.signedOutAs = name || null;
    // LR-20 (the LR.R11 side-by-side's pass 2, Q8): the screen is the message -- the sign-out's toast repeated its heading
    // and covered its sign-in line (844x390) or its title (640x360), as the artifact shows no toast there. Elsewhere (over
    // a game, the agreement's decline) the toast stays.
    S.toast = '';
    clearTimeout(this.toastTimer);
  }

  /* ---------- CX-14: the button mapping screen (`./render/remap`, over `../padBinding`) ---------- */

  /**
   * Pushes the button mapping screen (CX-14; CX.R13, OT.R60), as Rooms and Replays are pushed: the remap adapter's binding
   * machine opened (the one the setup page's Controller view drives), its changes heard, the pads read at once so the
   * first draw names the chosen pad; the focus on the first row. Options' state is kept for Circle's way back.
   */
  openRemap(): void {
    const R = this.A.remap;
    if (!R) return;
    const m = R.open();
    this.rmOff?.();
    this.rmOff = m.onChange((e) => { this.onRemap(m, e); });
    this.rmTeaching = false;
    m.frame();
    this.rmKey = '';
    this.S.screen = 'remap';
    this.S.rm = { row: remapActionRow(), mode: controllerStanceMode() };   // STANCE-TOP, DEAD-UP, SEP-ROWS: on the first binding, the rows above it
  }

  /** Circle on the screen (no listen): the machine closed, Options again on the Button mapping row it was opened from. */
  closeRemap(): void {
    this.rmOff?.(); this.rmOff = null;
    // The delta review's S1: a Skip's mark is the machine's (`PadBinding.teachDeclined`, recalled from storage or, where
    // storage refused it, the page load's visit store), so clearing the screen's own mark here loses no Skip on reopening.
    this.rmTeaching = false; this.S.rm.teachDeclined = false;
    this.A.remap?.close();
    this.rmKey = '';
    const S = this.S;
    if (S.overlay === 'confirm' && (S.confirmKind === 'conflict' || S.confirmKind === 'restore')) S.overlay = null;
    if (S.screen === 'remap') S.screen = 'options';
  }

  /**
   * LATER 380: a pad of another layout connected (`./input`'s `gamepadconnected`): one not yet taught opens this screen,
   * whose first press of it begins the pass ("teach me your pad"); one taught is a controller like any other. Not over a
   * dialog, and not when the screen is already up.
   */
  padOfOtherLayout(): void {
    const R = this.A.remap;
    // DS3-SXS (the review's point 5): nor over the Pressure controller setup, which keeps Button mapping's machine open
    // under it -- the probe would close that machine and pull the player out of the walkthrough.
    if (!R || this.S.overlay || this.S.screen === 'remap' || this.S.screen === 'pressureSetup') return;
    const probe = R.open();
    probe.frame();
    // LATER 2019: a pad whose pass was skipped is not offered it again (a one-time wizard): its connect is any pad's.
    const untaught = probe.teachable() && !probe.usable() && !probe.teachDeclined();
    R.close();
    if (!untaught) { this.toast('Controller connected'); this.render(); return; }
    this.openRemap();
    this.toast('A controller of another layout: teach it its buttons');
    this.render();
  }

  private binding(): PadBinding | null { return this.S.screen === 'remap' ? this.A.remap?.current() ?? null : null; }
  /** DS3-SXS: what the Pressure controller setup last drew (`remapFrame` redraws it when it changes). */
  private psKey = '';
  /** DS3-SXS: the walkthrough opened from its Button mapping row; Button mapping's machine stays open under it. */
  private openSetup(): void { this.S.screen = 'pressureSetup'; this.S.ps = { row: 0 }; this.psKey = ''; resetPressureSetupReadout(); }   // review F4
  /**
   * seat-merge's grant (OT.R177): the split's track dragged or pressed (`./input` `slideTo`, the console's one slider
   * drag): `frac` across the track picks the stop under the pointer -- the 5% grid within STANCE_SPLIT_BOUNDS_ADAPTATION
   * (`STANCE_SPLIT_STOPS`), each stop an equal cell, as drawn.
   */
  setupSlide(frac: number): boolean {
    const S = this.S;
    if (S.screen !== 'pressureSetup' || S.overlay) return false;
    const at = Math.max(0, Math.min(STANCE_SPLIT_STOPS.length - 1, Math.floor((Number.isFinite(frac) ? frac : 0) * STANCE_SPLIT_STOPS.length)));
    S.ps.row = PRESSURE_SETUP_TEST_ROW;
    setControllerStanceSplit(STANCE_SPLIT_STOPS[at]! / 100);
    this.render();
    return true;
  }
  /** DS3-SXS: Back from the walkthrough -- Button mapping again, on the walkthrough's row (the machine reopened if gone). */
  private closeSetup(): void {
    if (!this.A.remap?.current() || !this.rmOff) this.openRemap(); else this.S.screen = 'remap';
    const m = this.A.remap?.current() ?? null;
    if (m) this.S.rm.row = remapOwnRows() + remapExtras(m).indexOf('pressureSetup');
  }
  /**
   * DS3-SXS: the walkthrough's Connect -- the same as Button mapping's row (`PadBinding.connectPressure`, which is
   * `pressurePad.connect()` and the pad's selection; `pressurePad.connect()` alone if the machine is gone). The browser's
   * chooser needs a user gesture: a pad's press says how instead (DS3-PRESSURE (a)).
   */
  private setupConnect(): void {
    if (!this.gesture()) { this.legendError(PRESSURE_CONNECT_POINTER_WORDS); return; }
    const m = this.A.remap?.current() ?? null;
    const go = m ? m.connectPressure() : pressurePad.connect();
    // LATER 2018: the press asked only while the button order is unknown (no SXS preset, nothing saved), firmly.
    void go.then((ok) => { if (ok) this.toast(pressureConnectedToast(pressurePad.ordered())); this.render(); })
      .catch((e: unknown) => { this.toast(e instanceof Error ? e.message : 'Controller connection failed.'); this.render(); });
  }
  /** DS3-SXS: the walkthrough's presses -- Up / Down walk the steps, Cross on Connect connects, Circle goes back. */
  private pressSetup(b: Button): void {
    const S = this.S;
    if (b === 'up') S.ps.row = Math.max(0, S.ps.row - 1);
    else if (b === 'down') S.ps.row = Math.min(PRESSURE_SETUP_STEP_IDS.length - 1, S.ps.row + 1);
    else if (b === 'cross' && S.ps.row === PRESSURE_SETUP_CONNECT_ROW) this.setupConnect();
    // OT.R177: on the Test step Left / Right move the crouch / prone split one step; Square resets it to the PS2's.
    else if ((b === 'left' || b === 'right') && S.ps.row === PRESSURE_SETUP_TEST_ROW) setControllerStanceSplit(controllerStanceSplit() + (b === 'left' ? -1 : 1) * STANCE_SPLIT_BOUNDS_ADAPTATION.step);
    // Codex F2: Cross too -- Enter / Space on the focused Reset button reach here as Cross (`./input`), and the Reset
    // button is drawn only on the Test step's detail.
    else if ((b === 'square' || b === 'cross') && S.ps.row === PRESSURE_SETUP_TEST_ROW) resetControllerStanceSplit();
    else if (b === 'circle') this.closeSetup();
  }
  private remapListening(): boolean { return (this.binding()?.listening() ?? -1) >= 0; }

  /**
   * A binding is listened for and no question is asked: the page's pad walker stands down (`./input`), so the press meant
   * for the binding neither moves the focus nor acts (the setup page's view's `capturing`).
   */
  capturing(): boolean { return this.binding()?.capturing() ?? false; }

  /**
   * MODAL-CLOSE, OT.R62 (the owner, 2026-10-17: "esc in release builds: fine to add for players"): a popup is open -- a
   * dialog (`S.overlay`, any kind: the sign-in, the agreement, every Confirm, the news, the search and the Profile's field,
   * the launch screen, the extraction's popover, the replay viewer, the prototype's states panel), or Home's disc source
   * dropdown. Not while the button mapping screen listens for a binding (its own rule: the pad's Circle cancels the
   * listen, `pressRemap`), nor under the overlay's Report (its own Escape, `../modern/report`). A pushed screen is no popup.
   */
  /** LUI-20 (B): who holds the pad in the replay viewer over the page (`viewerOwner`); null elsewhere. */
  padOwner(): string | null {
    return this.S.overlay === 'viewer' ? viewerOwner(this.A.replays.watching?.()) : null;
  }

  popupOpen(): boolean {
    const S = this.S;
    if (this.capturing() || (this.A.report?.isOpen() ?? false)) return false;
    return S.accountOpen || S.overlay !== null || (S.screen === 'home' && (S.src.open || S.thm.open));
  }

  /**
   * MODAL-CLOSE, OT.R62: the keyboard's Escape (`./input`, every build) -- Circle's press while a popup is open, so it
   * closes what Circle closes there, an inner layer first (Decline's question back to the agreement); nothing otherwise.
   * Answers whether it was read.
   */
  escape(): boolean {
    if (!this.popupOpen()) return false;
    this.press('circle');
    return true;
  }

  /**
   * One frame of the binding machine, at the page's pad poll and before the walker reads the pad (`./input`): the pads
   * read, a listen advanced; the screen drawn again when what it shows changed (the pad, the listen and its seconds left,
   * the question, the profile).
   */
  remapFrame(now: number): void {
    this.viewerFrame();                                         // L3 on Watch
    const m = this.binding();
    if (m) m.frame(now);
    // PS2P: a pressure pad seen with no Stance mode stored, by whichever reader (this screen's, the console's pad, the
    // match's), waits for the front end's console: SEPARATE applied here and said once, as SEP-SHOW's touchpad Crouch is
    // (`../controllerInput` `applyPressureDefault`); never by the overlay's console, over a match (5d's fold, 2026-11-01:
    // "The mode must never change under the player in a match").
    const said = this.S.mode === 'page' ? applyPressureDefault() : null;
    if (said) { this.toast(said); this.render(); }
    // BIND-COLUMN: h59U9CLb's extras migrated into the second column -- what could not be carried said once (kept).
    const notice = takeBindsNotice();
    if (notice) { this.toast(notice); this.render(); }
    // DS3-SXS: the walkthrough's live checks and meters, redrawn on the frame what they show changes.
    if (this.S.screen === 'pressureSetup') {
      pressureSetupTick(now);                                   // review F4: the readout on the game frame
      const key = pressureSetupKey(pressureSetupLive(), this.S.ps.row);
      if (key !== this.psKey) { this.psKey = key; this.render(); }
      return;
    }
    if (!m) return;
    // LATER 380: on this screen a pad of another layout not yet taught begins its pass at its first press (it cannot
    // press Start: its buttons mean nothing to the console until it is taught), unless Not now was chosen.
    if (m.raw && m.teachable() && !m.usable() && !m.teachState() && !this.S.rm.teachDeclined && !m.teachDeclined() && m.raw.buttons.some((b) => b.pressed || b.value >= 0.5)) m.teach();
    this.unbindFrame(m, now);
    const q = m.question();
    const t = m.teachState(now);
    const hold = this.S.rm.unbindAt === undefined ? -1 : Math.round(((now - this.S.rm.unbindAt) / UNBIND_HOLD_MS_ADAPTATION) * 20);
    const key = [m.raw?.id ?? '', m.standard(), m.usable(), m.listening(), m.released(), secondsLeft(m), q ? q.refused ?? '?' : '', JSON.stringify(m.input.config),
      t ? `${t.step}:${t.waiting}:${Math.round(t.progress * 20)}` : '', m.holding(), Math.round(m.holdProgress(now) * 20), m.down().join(','),
      // BIND-COLUMN: the slot listened for, a combo's first button, both columns' binds and the page features', the unbind hold
      m.listeningSlot(), m.comboModifier(), JSON.stringify(m.input.binds), JSON.stringify(m.features()), this.S.rm.col ?? 0, hold, m.pressureStatus(),
      // LATER 2019 half 2: a drafting pad's draft (its rows, the missing line)
      m.drafting() ? JSON.stringify(m.draft()) : ''].join('|');
    if (key !== this.rmKey) { this.rmKey = key; this.render(); }
  }

  /**
   * The machine's events in the console's parts: a conflict opens the Confirm (Cancel focused, as every console Confirm
   * starts on its safe answer -- OT.R60's one design; the setup page's view focuses Swap -- but for a button the menus
   * need, WM-9 below); a binding taken
   * or a listen ended closes it; a binding taken, a cancel and Restore defaults are said on the toast in the setup page's
   * view's words; a timeout and a pad lost are failures, said on the legend's warn line (errors are not toasts).
   */
  private onRemap(m: PadBinding, e: BindingEvent): void {
    const S = this.S;
    const asking = S.overlay === 'confirm' && S.confirmKind === 'conflict';
    if (e.kind === 'teach') {
      this.rmTeaching = true;
    } else if (e.kind === 'taught') {
      this.rmTeaching = false;
      this.toast('Controller taught. Its buttons now work in the menus and in a match.');
    } else if (e.kind === 'end' && this.rmTeaching) {
      // LATER 380: the pass's own ends -- Skip (LATER 2019: kept per pad by the machine), a pad that sent nothing (the way
      // out: the mouse or touch, or later), a pad lost.
      this.rmTeaching = false;
      // The fresh review's SF-4: the screen's own mark too, so Skip sticks for this page load whatever the storage.
      // The delta review's S3: a re-teach's Skip (the pad still usable) only cancels -- said as such.
      if (e.why === 'cancelled') { this.S.rm.teachDeclined = true; this.toast(m.usable() ? TEACH_CANCELLED_WORDS : TEACH_SKIPPED_WORDS); }
      else if (e.why === 'timeout') { this.S.rm.teachDeclined = true; this.legendError('Nothing received from this controller. Use the mouse or touch, or teach it later in Settings · Controller.'); }
      else if (e.why === 'disconnected') this.legendError('Controller disconnected. Connect it and try again.');
    } else if (e.kind === 'conflict') {
      // WM-9, a labelled departure from OT.R60 for those conflicts only (a browser adaptation; the controller's product-track
      // call): on a rebind that conflicts with a button the menus need (START, Cross, Circle, the d-pad), the dialog opens
      // with SWAP focused, the lead line says why, and Replace is shown unavailable there; everywhere else OT.R60's
      // Cancel-first focus stands unchanged (`conflictOffer`: Cancel too where the action has no button to give).
      S.overlay = 'confirm'; S.confirmKind = 'conflict'; S.confirmRow = conflictOffer(m)?.first ?? 2;
    } else if (e.kind === 'refused') {
      this.host.announce(e.words);
    } else if (e.kind === 'bound' || e.kind === 'end') {
      if (asking) S.overlay = null;
      if (e.kind === 'bound') this.toast(`${m.bindName(e.action)} now uses ${m.label(e.physical)}.`);
      else if (e.why === 'cancelled') this.toast('Binding cancelled.');
      else if (e.why === 'timeout') this.legendError('No button received. Select a binding to try again.');
      else if (e.why === 'disconnected') this.legendError('Controller disconnected. Connect it and try again.');
    } else if (e.kind === 'restored') {
      this.toast('Default bindings and dead zone restored.');
    } else if (e.kind === 'slot') {
      if (asking) S.overlay = null;
      this.toast(slotSetWords(m, e.action, e.slot));   // BIND-COLUMN: a slot set or cleared, said as a binding is
    } else if (e.kind === 'drafted') {
      // LATER 2019 half 2: a drafting row set or cleared in the draft (the eleven set say `taught` above instead).
      const w = m.draftWords(e.action);
      this.toast(w ? `${m.bindName(e.action)} set to ${w}.` : `${m.bindName(e.action)} cleared.`);
    }
  }

  /**
   * Cross on the focused row: an action's row listens (refused, its lock said, without a standard-layout pad), and so do
   * Crouch and Prone (PP-5; SEPARATE's rows, STM.R1); the Stance mode's is a toggle; the dead zone's has no Cross.
   */
  private remapAct(): void {
    const m = this.binding();
    if (!m) return;
    const r = this.S.rm.row;
    const lock = remapLock(m);
    if (remapDeadSide(r)) return;
    // OBF-10b's review (1): Teach again, a row the pad reaches. OBF-13: Finish closes the screen, with its confirmation
    // (no lock: it closes with no controller too).
    const extra = remapExtraAt(m, r);
    if (extra === 'teach') { this.S.rm.teachDeclined = false; m.teach(); return; }
    // DS3-SXS UI: Connect is the setup screen's (`setupConnect`); the Connect row it had here is gone.
    if (extra === 'pressureSetup') { this.openSetup(); return; }   // DS3-SXS
    if (extra === 'finish') { this.closeRemap(); this.toast(REMAP_FINISH_TOAST); return; }
    // BIND-COLUMN: a page feature's row listens for its chosen slot -- a key needs no pad (no lock), a pad's press one.
    const feature = remapFeatureAt(m, r);
    if (feature) {
      if (!m.listen(FEATURE_BIND_BASE + PAGE_FEATURES.findIndex((f) => f.id === feature), this.S.rm.col ?? 0)) this.legendError(TEACH_BUSY_WORDS);
      return;
    }
    // PP-5: the Stance mode is the browser's, not the pad's -- no lock.
    if (r === REMAP_STANCE_ROW) { this.stanceModeStep(controllerStanceMode() === 'pop' ? 1 : -1); return; }
    if (lock) { this.lockedListen(m, lock.line); return; }
    // LATER 2019 half 2: a drafting pad's stick row listens for a stick axis; its rows listen in the primary only.
    const stick = remapStickAt(m, r);
    if (stick !== null) { if (!m.listen(STICK_BIND_BASE + stick, 0)) this.legendError(DRAFT_PRIMARY_ONLY_WORDS); return; }
    const drafting = m.drafting();
    // WM-9: the machine refuses only while the pass runs (the lock above caught the rest); said, never dropped.
    // BIND-COLUMN: an action's row listens for its chosen slot (Left / Right); Crouch and Prone have their primary only.
    const bind = remapBindOfRow(r);
    if (!m.listen(bind ?? remapActionOfRow(r), bind === undefined && !drafting ? this.S.rm.col ?? 0 : 0)) this.legendError(drafting ? DRAFT_PRIMARY_ONLY_WORDS : TEACH_BUSY_WORDS);
  }

  /**
   * BIND-COLUMN (the owner, 2026-11-29: "add a new feature to unbind an item by clicking on the row and unholding escape";
   * his answer: select or click a slot, then hold Escape about 1 s, a tap still backs out, the pad's back button the same):
   * Circle's press on a slot row (the pad's, Escape's or Backspace's through the menu keys, a click on the prompt) starts
   * the hold; each frame, held `UNBIND_HOLD_MS_ADAPTATION` clears the chosen slot (`PadBinding.clearSlot`: a menu button's
   * primary refused in today's words), let go sooner is Back. The held state is read off the pad's Circle (its binding's
   * physical button) and the bound-key reader's Escape and Backspace (`../controllerInput` `boundKeys`).
   */
  /** N3 (the review fold): the hold that cleared a slot, still held -- its autorepeats start no new hold, its release no Back. */
  private unbindSpent = false;
  private circleHeld(m: PadBinding): boolean {
    return m.down().includes(m.input.config.bindings[1] ?? 1) || boundKeys.isDown('Escape') || boundKeys.isDown('Backspace');
  }
  private unbindFrame(m: PadBinding, now: number): void {
    const S = this.S;
    if (this.unbindSpent && !this.circleHeld(m)) this.unbindSpent = false;
    const at = S.rm.unbindAt;
    if (at === undefined) return;
    if (m.listening() >= 0 || S.overlay || !remapSlotRow(m, S.rm.row)) { S.rm.unbindAt = undefined; return; }
    if (!this.circleHeld(m)) { S.rm.unbindAt = undefined; this.closeRemap(); this.render(); return; }
    if (now - at < UNBIND_HOLD_MS_ADAPTATION) return;
    S.rm.unbindAt = undefined;
    const feature = remapFeatureAt(m, S.rm.row);
    const stick = remapStickAt(m, S.rm.row);           // LATER 2019 half 2: a drafting pad's stick row
    const action = feature ? FEATURE_BIND_BASE + PAGE_FEATURES.findIndex((f) => f.id === feature) : stick !== null ? STICK_BIND_BASE + stick : remapActionOfRow(S.rm.row);
    this.unbindSpent = true;
    const refused = m.clearSlot(action, !feature && m.drafting() ? 0 : S.rm.col ?? 0);
    if (refused) this.legendError(refused);
    // Held on past the clear, the Circle is no Back: the hold is over (`unbindAt` cleared); its release does nothing.
    this.render();
  }

  /**
   * WM-9 (a browser adaptation, the product track): a binding asked of a locked pad. A pad of another layout not yet
   * taught begins its pass, as Cross does on it (LATER 380's lock), said in words; no pad says its own lock line.
   */
  private lockedListen(m: PadBinding, line: string): void {
    if (m.raw && m.teachable() && !m.usable()) {
      if (m.teachState()) { this.legendError(TEACH_BUSY_WORDS); return; }
      this.S.rm.teachDeclined = false;
      if (m.teach()) this.toast(TEACH_FIRST_WORDS);          // the review's F-WM9-3: said only when the pass began
      return;
    }
    this.legendError(line);
  }

  /**
   * PP-5: the Stance mode stepped (COMBINED, SEPARATE), clamped; its toggle cue when it changed. STM.R1: entering SEPARATE,
   * the open pad's unbound Prone takes Triangle's button (`PadBinding.enterSeparate`; a bound one kept, Crouch left
   * unbound: STM.R1a, but for a free touchpad, SEP-SHOW); leaving it, the binds stay in the profile, hidden. The rows follow the mode (`remapRowCount`), the
   * focus clamped by `normalize` where it would fall past the end.
   */
  private stanceModeStep(d: number): void {
    const to = d > 0 ? 'separate' : 'pop';
    if (to === controllerStanceMode()) return;
    // SEP-SHOW: a touchpad pad's unbound Crouch bound to a free touchpad on the way in, said.
    if (to === 'separate' && this.binding()?.enterSeparate()) this.toast(TOUCHPAD_CROUCH_TOAST);
    this.setRemapStance(to);
    this.toggled();
  }

  /**
   * SEP-ROWS: the Stance mode saved from the mapping screen, the focus moved with its row at once (`remapRowAcrossModes`:
   * the switch keeps it; `normalize` does the same for a mode changed anywhere else), so no press between this and the
   * next draw lands on a row by its old number.
   */
  private setRemapStance(to: 'pop' | 'separate'): void {
    const from = this.S.rm.mode ?? controllerStanceMode();
    setControllerStanceMode(to);
    this.S.rm.row = remapRowAcrossModes(this.S.rm.row, from, to);
    this.S.rm.mode = to;
  }

  /** Left / Right on a tuner row: the dead zone by 1 % (0-40 %), the Stance mode, clamped; on a slot row, the slot. */
  private remapStep(d: number): void {
    if (this.S.rm.row === REMAP_STANCE_ROW) { this.stanceModeStep(d); return; }
    const m = this.binding();
    if (m && remapFeatureAt(m, this.S.rm.row)) { this.S.rm.col = d < 0 ? 0 : 1; return; }   // a page feature's: never locked
    if (!m || remapLock(m)) return;
    const r = this.S.rm.row;
    // BIND-COLUMN: on a row with two slots Left chooses the primary, Right the second.
    if (remapSlotRow(m, r)) { this.S.rm.col = d < 0 || m.drafting() ? 0 : 1; return; }   // LATER 2019 half 2: the primary only
    const side = remapDeadSide(r);   // LATER 1962: each stick's row moves its own value
    if (side) {
      const at = Math.round(m.deadZones()[side === 'left' ? 0 : 1] * 100);
      const to = Math.max(0, Math.min(DEAD_VALUES.length - 1, at + d));
      if (to !== at) m.setDeadZone(side, to / 100);
    }
  }

  /**
   * The screen's presses. While a binding is listened for, every pad button is the binding's (the walker stands down);
   * what reaches here then is a key (a development build's keymap, CX.R6) or a click on the legend, and only Circle
   * acts: it cancels the listen. Otherwise Up / Down walk the rows, Cross changes the row, Left / Right step a tuner,
   * Square resets one, Triangle asks Restore defaults, Circle goes back.
   */
  private pressRemap(b: Button): void {
    const S = this.S;
    const m = this.binding();
    if (!m) { S.screen = 'options'; return; }
    // LATER 380: the pass's keys as the pad does them (#491's review, 3). LATER 2019: Circle is Skip on any step (the whole
    // pass left; the taught Circle's tap on the pad, or the prompt's click), Cross is Next on a step that may be skipped;
    // before it, Cross begins it and Circle goes back -- but a pad whose pass was skipped walks the list (its Teach row).
    if (m.teachState()) { if (b === 'circle') m.skipPass(); else if (b === 'cross') m.skipStep(); return; }
    if (m.raw && m.teachable() && !m.usable() && !m.teachDeclined()) { if (b === 'cross') { this.S.rm.teachDeclined = false; m.teach(); } else if (b === 'circle') this.closeRemap(); return; }
    if (m.listening() >= 0) { if (b === 'circle') m.cancel(); return; }
    const lock = remapLock(m);
    if (b === 'up') S.rm.row = Math.max(0, S.rm.row - 1);
    else if (b === 'down') S.rm.row = Math.min(remapRowCount(m) - 1, S.rm.row + 1);
    else if (b === 'cross') this.remapAct();
    else if (b === 'left' || b === 'right') this.remapStep(b === 'left' ? -1 : 1);
    else if (b === 'square' && S.rm.row === REMAP_STANCE_ROW) {
      if (controllerStanceMode() !== 'pop') { this.setRemapStance('pop'); this.toast(`Stance mode reset to ${STANCE_MODE_WORDS.pop}`); }
    } else if (b === 'square' && !lock) {
      const def = defaultController();
      const bind = remapBindOfRow(S.rm.row);                     // STM.R1: SEPARATE's rows only
      if (remapDeadSide(S.rm.row)) { m.resetDeadZones(); this.toast(`${PAD_DEAD_ZONES_RESET_WORDS} ${Math.round(def.deadZone * 100)}%`); }   // LATER 1962: both sticks
      else if (bind !== undefined) {
        if (bind === CROUCH_BIND) m.setCrouch(def.crouch); else m.setProne(def.prone);
        this.toast(`${m.bindName(bind)} unbound`);
      }
    } else if (b === 'triangle') {
      if (lock) this.legendError(lock.line);
      else { S.overlay = 'confirm'; S.confirmKind = 'restore'; S.confirmRow = 0; }
    } else if (b === 'circle' && this.unbindSpent) {
      // N3: a repeat of the Circle (Escape) that just cleared a slot: nothing until it is let go.
    } else if (b === 'circle' && remapSlotRow(m, S.rm.row) && (!lock || remapFeatureAt(m, S.rm.row)) && this.circleHeld(m)) {
      // BIND-COLUMN: on a slot row a held Circle (or Escape) is a hold -- held on, it clears the chosen slot; let go sooner,
      // Back (`unbindFrame`). A press with nothing held (a click on the prompt) is Back at once, as before.
      S.rm.unbindAt ??= m.now();
    } else if (b === 'circle') this.closeRemap();
  }

  /**
   * The conflict's Confirm: Up / Down (Left / Right) between Swap, Replace and Cancel; Cross answers; Circle is Cancel.
   * WM-9: an answer shown unavailable (`conflictOffer`) is passed over, and Cross on one (its click) answers nothing -- the
   * focus back on the first answer.
   */
  private pressConflict(b: Button): void {
    const S = this.S;
    const m = this.binding();
    const offer = m ? conflictOffer(m) : null;
    const ok = (r: number): boolean => offer?.available[r] ?? true;
    if (b === 'up' || b === 'left' || b === 'down' || b === 'right') {
      const d = b === 'up' || b === 'left' ? -1 : 1;
      let r = S.confirmRow + d;
      while (r >= 0 && r <= 2 && !ok(r)) r += d;
      if (r >= 0 && r <= 2) S.confirmRow = r;
    } else if (b === 'cross') {
      if (ok(S.confirmRow)) m?.answer((['swap', 'replace', 'cancel'] as const)[S.confirmRow] ?? 'cancel');
      else S.confirmRow = offer?.first ?? 2;
    } else if (b === 'circle') m?.answer('cancel');
    if (!m?.question()) S.overlay = null;                // answered, or the machine gone; a refused Replace keeps it
  }

  /* ---------- CX-LOADOUTS: the Armory's loadouts (`./render/loadouts`, over `./adapters/loadouts`) ---------- */

  /**
   * Pushes a side's mission list from the Armory's row, as Rooms and Replays are pushed: the focus on its first row, the
   * account's records read now if they are not (on demand, OT.R14).
   */
  openLoadouts(side: LoadoutSide): void {
    const L = this.A.loadouts;
    if (!L) return;
    this.S.screen = 'loadouts';
    this.S.lo = { side, row: 0, edit: 0 };
    L.open(side);
  }

  /** Circle on the list: Profile again, on the side's loadouts row (CX-31: found by title). */
  private closeLoadouts(): void {
    this.S.screen = 'loadoutSides';
    this.S.lo.row = this.S.lo.side === 'seal' ? 0 : 1;
  }

  /** The editor of `mission`, its focus on the type: its world asked of the disc. */
  private openLoadoutEditor(mission: string): void {
    this.S.screen = 'loadout';
    // A deep link's segment must not outlive the editor opened from the list.
    this.S.lo = { side: this.S.lo.side, row: this.S.lo.row, edit: 0 };
    this.A.loadouts?.edit(mission);
  }

  /** Back from the editor to the list, on the mission's row; its edits dropped. */
  leaveLoadoutEditor(): void {
    const S = this.S;
    const L = this.A.loadouts;
    const v = L?.editor();
    L?.close();
    if (S.overlay === 'confirm' && (S.confirmKind === 'loadout-leave' || S.confirmKind === 'loadout-defaults')) S.overlay = null;
    S.screen = 'loadouts';
    const i = v?.kind === 'ok' ? loadoutRows(this.A).findIndex((r) => r.mission === v.mission) : -1;
    if (i >= 0) S.lo.row = i;
  }

  /** A save's or a Defaults' outcome: the toast says it landed, the warn line a refusal (errors are not toasts). */
  private loadoutOutcome(p: Promise<LoadoutOutcome | null> | null): void {
    if (!p) return;
    this.render();                                                    // the save out: the Save row says so
    p.then((r) => {
      if (r?.ok) this.toast(r.words);
      else if (r) this.legendError(r.words);
      this.render();
    }, () => { this.render(); });
  }

  /**
   * Cross on a locked screen: signed out, the console's sign-in; the disc out, its chooser (over a game page the overlay's
   * lock, `chooseDisc`); a round running, its line again on the warn line.
   */
  private loadoutLocked(v: LoadoutLocked): void {
    if (v.lock === 'sign-in') this.openSignIn();
    else if (v.lock === 'disc') this.chooseDisc();
    else this.legendError(v.line);
  }

  /**
   * The two screens' presses. The list: Up / Down walk its rows, Cross opens the mission (a record not offered says so;
   * a refusal's Cross is Try again; a locked list's, its way out), Circle goes back, Triangle the account. The editor: Up
   * / Down walk the type, the five slots and Save; Left / Right step the type or a slot (`./adapters/loadouts`
   * `LOADOUT_ROLLER_PRESS_ADAPTATION`); Cross on Save, and Square on a slot -- the original ARMORY's Square on a weapon row
   * stores the record (S5, `StoringLoadout`, `CharacterProfile` mode 1: `../armoryState`; its `comeFromLan || eqLimit !==
   * 0` gate never fires here, `./loadoutModel` `LOADOUT_EDITOR_NO_GAME_ADAPTATION`) -- save; the type has no Square (the
   * original's character select has none); Triangle asks Defaults behind the Confirm; Circle goes back, asking first
   * while there are unsaved changes. Each Confirm starts on its safe answer (No).
   */
  private pressLoadouts(b: Button): void {
    const S = this.S;
    const L = this.A.loadouts;
    if (!L) { S.screen = 'home'; return; }
    if (S.screen === 'loadouts') {
      const v = L.list();
      const rows = v.kind === 'ok' ? v.rows : [];
      if (b === 'up') S.lo.row = Math.max(0, S.lo.row - 1);
      else if (b === 'down') S.lo.row = Math.max(0, Math.min(rows.length - 1, S.lo.row + 1));
      else if (b === 'circle') this.closeLoadouts();
      else if (b === 'triangle') this.account();
      else if (b === 'cross') {
        if (v.kind === 'locked') this.loadoutLocked(v);
        else if (v.kind === 'failed') L.retry();
        else {
          const r = rows[S.lo.row];
          if (r?.state === 'unoffered') this.legendError(LOADOUT_UNOFFERED_WORDS);
          else if (r) this.openLoadoutEditor(r.mission);
        }
      }
      return;
    }
    const v = L.editor();
    if (v.kind !== 'ok') {
      if (b === 'circle') this.leaveLoadoutEditor();
      else if (b === 'cross' && v.kind === 'locked') this.loadoutLocked(v);
      return;
    }
    const r = S.lo.edit;
    const ask = (kind: 'loadout-leave' | 'loadout-defaults'): void => { S.overlay = 'confirm'; S.confirmKind = kind; S.confirmRow = 0; };
    if (b === 'up') S.lo.edit = Math.max(0, r - 1);
    else if (b === 'down') S.lo.edit = Math.min(LOADOUT_SAVE_ROW, r + 1);
    else if (b === 'left' || b === 'right') { if (r < LOADOUT_SAVE_ROW) L.step(r, b === 'left' ? -1 : 1); }
    else if (b === 'cross') { if (r === LOADOUT_SAVE_ROW) this.loadoutOutcome(L.save()); }
    else if (b === 'square') { if (r >= 1 && r < LOADOUT_SAVE_ROW) this.loadoutOutcome(L.save()); }
    else if (b === 'triangle') { if (!v.busy) ask('loadout-defaults'); }
    else if (b === 'circle') { if (v.dirty) ask('loadout-leave'); else this.leaveLoadoutEditor(); }
  }

  /* ---------- CX-PERSONA: the Profile's Persona and Service record (`./render/profile`, over `./adapters/profile`) ---------- */

  /** Pushes the persona list from the Profile's row, its focus on the first row; the universe a new persona needs asked now. */
  private editingCard?: 1 | 2;
  openPersona(slot?: 1 | 2): void {
    const P = this.A.profile;
    if (!P) return;
    this.editingCard = slot;
    this.S.screen = 'persona';
    this.S.pf.row = 0;
    if (slot) P.open('persona', slot);
    else P.open('persona');
  }

  /** Pushes the Service record from the Profile's row: the record, the loadouts and the rank read now (OT.R14). */
  openRecord(): void {
    const P = this.A.profile;
    if (!P) return;
    this.S.screen = 'record';
    this.S.pf.rec = 0;
    P.open('record');
  }

  /** Back to the Profile category, on the row the screen was opened from. */
  private closeProfile(item: number): void {
    const S = this.S;
    const at = Math.max(0, CATS.findIndex((c) => c.id === 'profile'));
    S.screen = 'home';
    S.cat = at;
    const preceding = this.A.linked?.rows(S, this.A).length ?? 0;
    S.item[at] = item === 3 && this.A.linked?.connected && preceding ? preceding - 1 : preceding + item;
    if (item === 3 && this.editingCard) {
      this.openPassword(this.editingCard);
      this.editingCard = undefined;
    }
  }

  /** The persona list again, on the row of `kind` (and `id`, a persona's). */
  private toPersonaList(kind: 'persona' | 'new', id: string | null = null): void {
    this.S.screen = 'persona';
    const i = personaItems(this.A).findIndex((x) => x.kind === kind && (kind !== 'persona' || x.id === id));
    if (i >= 0) this.S.pf.row = i;
  }

  /** An edit's outcome: the toast says it landed, the warn line a refusal (errors are not toasts). */
  private personaOutcome(r: PersonaOutcome): boolean {
    if (r.ok) { if (r.words) this.toast(r.words); } else this.legendError(r.words);
    return r.ok;
  }

  /** Opens the text field over the on-screen keyboard on `text`, its first letter key focused (the Search dialog's start). */
  private openField(target: FieldTarget, text: string): void {
    this.S.overlay = 'field';
    this.S.fd = { target, text, kr: 1, kc: 0, shift: false, typing: false, error: '' };
  }

  fType(ch: string): void {
    const fd = this.S.fd;
    fd.error = '';
    if (Array.from(fd.text).length < fieldMeta(this.S, this.A).cap) fd.text += fd.shift || this.S.shiftHeld === true ? ch.toUpperCase() : ch;
  }

  /** The field's text clipped to its cap (typed on a real keyboard). */
  fClip(): void {
    const fd = this.S.fd;
    fd.text = Array.from(fd.text).slice(0, fieldMeta(this.S, this.A).cap).join('');
  }

  fKey(r: number, c: number): void {
    const fd = this.S.fd;
    if (r < 4) { const ch = OSK_ROWS[r]?.[c]; if (ch) this.fType(ch); }
    else if (c === 0) fd.shift = !fd.shift;
    else if (c === 1) this.fType(' ');
    else if (c === 2) fd.text = Array.from(fd.text).slice(0, -1).join('');
    else this.fDone();
  }

  /**
   * The field's Done: the edit sent through the adapter (the section's checks there); landed, the field closes and the
   * toast says so; refused, the field stays open with the refusal on its error line, in the section's words. The new
   * persona's two fields are kept for its Create.
   */
  fDone(): void {
    const S = this.S;
    const P = this.A.profile;
    const t = S.fd.target;
    const text = S.fd.text;
    if (t.kind === 'share-code') {
      // DSH-4: the sender's typed code; a code, the dialog asks as the link's would; else the field says why.
      if (!this.A.discShare?.choose(text)) { S.fd.error = SHARE_CODE_BAD; return; }
      S.snd = { row: 0, shut: false };
      S.overlay = 'share';
      return;
    }
    if (t.kind === 'option') {
      // CROSSHAIR-COLOUR: a typed Settings row; kept, the field closes on its row; refused, it stays and says why.
      const refused = this.A.options.typed ? this.A.options.typed.set(t.row, text) : null;
      if (refused) { S.fd.error = refused; return; }
      S.overlay = null;
      return;
    }
    if (t.kind === 'new-name' || t.kind === 'new-town') {
      if (t.kind === 'new-name') S.pf.nw.name = text; else S.pf.nw.town = text;
      S.overlay = null;
      return;
    }
    if (!P) { S.overlay = null; return; }
    const id = S.pf.id ?? '';
    const r = t.kind === 'match-name' ? P.setMatchName(text) : t.kind === 'town' ? P.setTown(id, text) : P.setPhrase(t.phrase, t.slot, text);
    if (!r.ok) { S.fd.error = r.words; return; }
    S.overlay = null;
    if (r.words) this.toast(r.words);
  }

  /** The field's presses: the on-screen keyboard's grid and Cross; Square deletes, Triangle a space, L2 Shift, R2 Done; Circle cancels. */
  private pressField(b: Button): void {
    const fd = this.S.fd;
    if (b === 'circle') this.S.overlay = null;
    else if (b === 'square') fd.text = Array.from(fd.text).slice(0, -1).join('');
    else if (b === 'triangle') this.fType(' ');
    else if (b === 'l2') fd.shift = !fd.shift;
    else if (b === 'r2') this.fDone();
    else if (b === 'cross') this.fKey(fd.kr, fd.kc);
    else oskStep(fd, b);                                              // OPTIONS is not read on a text field
  }

  /** Delete's Yes: the persona removed from the card; the list again, on New persona (the section's focus after a delete). */
  private deletePersona(): void {
    const P = this.A.profile;
    const id = this.S.pf.id;
    if (!P || id === null) return;
    if (!this.personaOutcome(P.remove(id))) return;
    this.S.pf.id = null;
    this.toPersonaList('new');
  }

  /**
   * The four screens' presses. The list: Up / Down walk its rows; Cross on a persona opens its editor (read only under
   * the lock), on New persona its form (or the universe's Try again), on the match name its field; a locked row says its
   * line. The editor: Up / Down walk the home town, the gender, the ten phrases and Delete; Cross opens a field, flips the
   * gender or asks Delete's Confirm (No first); Left / Right step the gender, written at once. The new persona: its two
   * fields, its gender, Create. The Service record: Up / Down walk its lines, Square reads it again, Cross a refusal's Try
   * again or, signed out, the sign-in. Circle goes back everywhere (the new persona's is its Cancel); Triangle the account.
   */
  private pressProfile(b: Button): void {
    const S = this.S;
    const P = this.A.profile;
    if (!P) { S.screen = 'home'; return; }
    if (b === 'triangle') { this.account(); return; }
    if (S.screen === 'persona') {
      const items = personaItems(this.A);
      if (b === 'up') S.pf.row = Math.max(0, S.pf.row - 1);
      else if (b === 'down') S.pf.row = Math.max(0, Math.min(items.length - 1, S.pf.row + 1));
      else if (b === 'circle') this.closeProfile(3);
      else if (b === 'cross') {
        const it = items[S.pf.row];
        if (!it) return;
        if (it.locked) this.legendError(it.locked);
        else if (it.kind === 'persona' && it.id) { S.pf.id = it.id; S.pf.edit = PERSONA_TOWN_ROW; S.screen = 'personaEdit'; }
        else if (it.kind === 'new' && it.retry) P.retryHost();
        else if (it.kind === 'new' && it.verb) { S.screen = 'personaNew'; S.pf.nw = { name: '', town: '', gender: 0, row: 0 }; }
        else if (it.kind === 'match-name') this.openField({ kind: 'match-name' }, P.matchName());
      }
      return;
    }
    if (S.screen === 'personaEdit') {
      const v = S.pf.id === null ? null : P.editor(S.pf.id);
      if (!v || v.kind !== 'ok') { if (b === 'circle') this.toPersonaList('persona'); return; }
      const r = S.pf.edit;
      if (b === 'up') S.pf.edit = Math.max(0, r - 1);
      else if (b === 'down') S.pf.edit = Math.min(PERSONA_EDIT_ROWS - 1, r + 1);
      else if (b === 'circle') this.toPersonaList('persona', v.id);
      else if (b === 'left' || b === 'right') {
        if (r !== PERSONA_GENDER_ROW) return;
        if (v.locked) { this.legendError(v.locked); return; }
        this.personaOutcome(P.setGender(v.id, b === 'left' ? 0 : 1));
      } else if (b === 'cross') {
        if (v.locked) { this.legendError(v.locked); return; }
        const row = editorRows(v)[r];
        if (r === PERSONA_TOWN_ROW) this.openField({ kind: 'town' }, v.town);
        else if (r === PERSONA_GENDER_ROW) this.personaOutcome(P.setGender(v.id, v.gender === 1 ? 0 : 1));
        else if (r === PERSONA_DELETE_ROW) { S.overlay = 'confirm'; S.confirmKind = 'persona-delete'; S.confirmRow = 0; }
        else if (r >= PERSONA_PHRASE_ROW && row?.phrase) this.openField({ kind: 'phrase', phrase: row.phrase.kind, slot: row.phrase.slot }, row.phrase.own ? row.phrase.value : '');
      }
      return;
    }
    if (S.screen === 'personaNew') {
      const n = S.pf.nw;
      if (b === 'up') n.row = Math.max(0, n.row - 1);
      else if (b === 'down') n.row = Math.min(PERSONA_NEW_ROWS - 1, n.row + 1);
      else if (b === 'circle') this.toPersonaList('new');
      else if (b === 'left' || b === 'right') { if (n.row === PERSONA_NEW_GENDER_ROW) n.gender = b === 'left' ? 0 : 1; }
      else if (b === 'cross') {
        if (n.row === 0) this.openField({ kind: 'new-name' }, n.name);
        else if (n.row === 1) this.openField({ kind: 'new-town' }, n.town);
        else if (n.row === PERSONA_NEW_GENDER_ROW) n.gender = n.gender === 1 ? 0 : 1;
        else if (n.row === PERSONA_NEW_CREATE_ROW) {
          const r = P.create({ name: n.name, town: n.town, gender: n.gender });
          // After a create, its home town's Edit (the section's focus rule): the new persona's editor on its first row.
          if (this.personaOutcome(r) && r.id) { S.pf.id = r.id; S.pf.edit = PERSONA_TOWN_ROW; S.screen = 'personaEdit'; }
        }
      }
      return;
    }
    const v = P.record();
    if (b === 'up') S.pf.rec = Math.max(0, S.pf.rec - 1);
    else if (b === 'down') S.pf.rec = Math.max(0, Math.min(recordRows(this.A).length - 1, S.pf.rec + 1));
    else if (b === 'circle') this.closeProfile(0);
    else if (b === 'square') { if (v.kind === 'signed-in') P.retry(); }
    else if (b === 'cross') {
      if (v.kind === 'signed-out') this.openSignIn();
      else if (v.record.kind === 'failed') P.retry();
    }
  }

  /* ---------- CX-LOBBIES: a room's and a game's detail, Custom matches (`./render/lobbies`) ---------- */

  /**
   * On the launcher, opening a room or a game makes it the launch target (kept by id in `lobbySelection`, where the
   * launch reads it), as Browse rooms' Cross made a game one before CX-LOBBIES; and, as then, it outlives the screens:
   * Circle keeps it. Only these let it go -- another picked, Clear target (`clearTarget`), a sign-out (`signOutNow`),
   * and in the rooms adapter a lost session or its row gone from the list. A full room is not made the target and the
   * one held stays (567e767cf's `roomPick`: the toast, nothing changed). In the overlay nothing is a target
   * (OVERLAY-CONSOLE: the rooms read only).
   */
  private setTarget(id: string): void {
    const S = this.S;
    if (S.mode === 'overlay') return;
    const r = this.A.rooms.row?.(id) ?? null;
    if (!r || r.id === S.rooms.selected) return;
    if (roomFull(r)) { this.toast(`Room ${r.name} is full`); return; }
    S.rooms.selected = r.id;
    this.A.rooms.select?.(r.id);
    this.host.announce(`Launch target: ${r.name}`);
  }

  /** Clear target (L1 on Browse rooms, a room's and a game's screen, while one is set): the launch target let go. */
  private clearTarget(): void {
    const S = this.S;
    if (S.mode === 'overlay' || S.rooms.selected === null) return;
    S.rooms.selected = null;
    this.A.rooms.select?.(null);
    this.host.announce('Launch target cleared');
  }

  /** Pushes a briefing room's detail from its Browse rooms row: its games, then its players; the focus on its first row. */
  openRoom(id: string): void {
    const S = this.S;
    S.screen = 'room';
    S.lb.room = id;
    S.lb.row = 0;
    forgetFocus(S, 'room');
    this.setTarget(id);
  }

  /** Pushes a game's detail -- from a room's list (`room`) or its own Browse rooms row (`rooms`). */
  openGame(id: string, from: 'room' | 'rooms'): void {
    const S = this.S;
    S.screen = 'game';
    S.lb.game = id;
    S.lb.grow = 0;
    S.lb.from = from;
    this.setTarget(id);
  }

  /** Browse rooms again, the focus on the row `id` when it is drawn there; the target kept (the fold: as Browse rooms kept it). */
  private toRooms(id: string | null): void {
    const S = this.S;
    S.screen = 'rooms';
    forgetFocus(S, 'rooms');
    const i = id === null ? -1 : visibleRooms(S, this.A).findIndex((r) => r.id === id);
    if (i >= 0) S.rooms.row = i;
  }

  /** Pushes Custom matches from Play online's row, the focus on its first row: its read starts with the draw (`sync`). */
  openCustom(): void {
    if (!this.A.custom) return;
    this.S.screen = 'custom';
    this.S.lb.crow = 0;
    forgetFocus(this.S, 'custom');
  }

  /** Circle on Custom matches: Play online again, on its row. */
  private closeCustom(): void {
    const S = this.S;
    const at = Math.max(0, CATS.findIndex((c) => c.id === 'online'));
    S.screen = 'home';
    S.cat = at;
    S.item[at] = Math.max(0, homeItems('online', S, this.A).findIndex((x) => x.act === 'custom'));
  }

  /** The list answered again: said once it has, a failure on the legend's warn line (errors are not toasts). */
  private refreshRooms(): void {
    this.A.rooms.refresh().then(() => {
      const st = this.A.rooms.status?.();
      if (st?.kind === 'failed') this.legendError(st.words); else this.toast('Room list updated');
      this.render();
    }, () => { this.render(); });
  }

  /**
   * LR2 review F2 (LR-37 (9)): Browse rooms' Square reads again what its filter shows -- CLASSIC the classic rooms (the
   * rooms' own refresh, `refreshRooms`), CUSTOM the custom matches (their adapter's `refresh`, as the old Custom matches
   * screen's Square), ALL both -- and says once they have answered what was read: "Room list updated", "Custom matches
   * updated", or both in one line. The rooms' failure is the legend's warn line, as `refreshRooms` says it. With no custom
   * matches adapter, ALL is the rooms alone and CUSTOM reads nothing. A browser adaptation, nothing of the game.
   */
  private refreshBrowse(): void {
    const kind = this.S.rooms.kind;
    const custom = kind !== BROWSE_CLASSIC ? this.A.custom : undefined;
    if (kind === BROWSE_CUSTOM) {
      custom?.refresh().then(() => { this.toast('Custom matches updated'); this.render(); }, () => { this.render(); });
      return;
    }
    if (!custom) { this.refreshRooms(); return; }
    Promise.all([this.A.rooms.refresh(), custom.refresh()]).then(() => {
      const st = this.A.rooms.status?.();
      if (st?.kind === 'failed') this.legendError(st.words); else this.toast('Rooms and custom matches updated');
      this.render();
    }, () => { this.render(); });
  }

  /**
   * The three screens' presses (the retired section's pad, MU2-5, in the console's grammar). A room (LUI-9, the Browse
   * template's tabs): L1 / R1 show its Games or its Players tab, on the tab's first row; Up / Down walk the tab shown;
   * Cross on a game opens it. A game: Up / Down walk its lines, read only. Circle backs out one level -- a game opened in
   * a room back to that room, a room or a game back to Browse rooms on its row -- and keeps the launch target; L1 is Clear
   * target on a game (on a room L1 is its tabs; Browse rooms and the game keep Clear target). Square reads the list again.
   * Custom matches: Up / Down walk the lobbies, Cross is JOIN (the forge at the lobby, a change of page; locked over a game
   * page, its line on the warn line), Circle back to Play online, Square reads them again. Triangle is the account.
   */
  private pressLobbies(b: Button): void {
    const S = this.S;
    if (b === 'triangle') { this.account(); return; }
    if (S.screen === 'custom') {
      const items = customItems(S, this.A);
      if (b === 'up') S.lb.crow = Math.max(0, S.lb.crow - 1);
      else if (b === 'down') S.lb.crow = Math.max(0, Math.min(items.length - 1, S.lb.crow + 1));
      else if (b === 'circle') this.closeCustom();
      else if (b === 'square') this.A.custom?.refresh().then(() => { this.toast('Custom matches updated'); this.render(); }, () => { this.render(); });
      else if (b === 'cross') {
        const it = items[S.lb.crow];
        if (it?.kind !== 'match' || it.id === undefined) return;
        if (overGame(S)) { this.legendError(OVERLAY_LOCK_WORDS.join); return; }   // OT.R60: the forge would take the game's page
        this.A.custom?.join(it.id);
      }
      return;
    }
    if (b === 'square') { this.refreshRooms(); return; }
    if (b === 'l1' && S.screen !== 'room') { this.clearTarget(); return; }
    if (S.screen === 'room') {
      const items = lobbyRoomItems(this.A, S.lb.room);
      const [lo, hi] = roomTabRows(this.A, S.lb.room, roomTabOf(this.A, S.lb.room, S.lb.row));   // LUI-9: the tab shown
      if (b === 'up') S.lb.row = Math.max(lo, S.lb.row - 1);
      else if (b === 'down') S.lb.row = Math.max(lo, Math.min(hi, S.lb.row + 1));
      else if (b === 'l1' || b === 'r1') S.lb.row = roomTabRows(this.A, S.lb.room, b === 'l1' ? 0 : 1)[0];
      else if (b === 'l2' || b === 'r2') { if (briefingCardFlips(S, this.A)) flipBriefingCard(S); }   // LUI-12: the card view
      else if (b === 'circle') this.toRooms(S.lb.room);
      else if (b === 'cross') {
        const it = items[S.lb.row];
        if (it?.kind === 'game' && it.id !== undefined) this.openGame(it.id, 'room');
      }
      return;
    }
    const n = lobbyGameItems(this.A, S.lb.game).length;
    if (b === 'up') S.lb.grow = Math.max(0, S.lb.grow - 1);
    else if (b === 'down') S.lb.grow = Math.max(0, Math.min(n - 1, S.lb.grow + 1));
    else if (b === 'circle') {
      const room = S.lb.from === 'room' ? S.lb.room : null;
      if (room !== null && this.A.rooms.room?.(room).kind === 'ok') {
        const game = S.lb.game;
        S.screen = 'room';
        S.lb.game = null;
        const i = lobbyRoomItems(this.A, room).findIndex((x) => x.id === game);
        if (i >= 0) S.lb.row = i;
        forgetFocus(S, 'room');
      } else {
        const game = S.lb.game;
        S.lb.game = null;
        this.toRooms(game);
      }
    }
  }

  /* ---------- the grammar: one press handler per context ---------- */

  /**
   * Where the focus is on the console's own screens (Home's category, its item and the disc source dropdown's row; Browse
   * rooms' and the replays' rows; Options' tab, zone and row): a move is a press that changes it. `source` false leaves
   * the dropdown's row out (CX-51's taps: its opening and closing are not moves).
   */
  private focusKey(source = true): string {
    const S = this.S;
    return [S.screen, S.cat, S.item[S.cat] ?? 0, S.thm.open ? `t${S.thm.row}` : '-', S.chk.open ? `c${S.chk.row}${S.chk.send ? `:${S.chk.at ?? ''}` : ''}` : '-', S.opt.panel ?? '-', source && S.src.open ? S.src.row : '-', S.rooms.row, S.rooms.kind, S.rp.row, S.opt.cat, S.opt.zone, S.opt.row, S.rm.row, S.lo.row, S.lo.edit, S.pf.row, S.pf.edit, S.pf.nw.row, S.pf.rec, S.lb.row, S.lb.grow, S.lb.crow, S.sv.row, S.md.row].join('|');   // RB-5: Server's and Mods' rows
  }

  /**
   * One press. CX-20 (CX.R12, the owner, 2026-10-12: "R1/L1 should make the same sound as changing items"): a press of the
   * D-pad or a shoulder that moves the focus on a screen -- to another item, row or tab, or, by L1 / R1 or Left / Right, to
   * another category -- calls the console's one menu-move cue (`Adapters.cue.selection`, the original's menus' cue at a
   * focus move: `@s2u/ui` `UiSoundCues.selection`), the same function for every move; none when nothing moved (an end
   * clamped, a roller's value stepped) and none in a dialog. The console page wires no sound to it yet (the plan's Log,
   * CX-20): absent, the move is silent.
   */
  press(b: Button): void {
    // CX-12: a page by L2 / R2 is a move too, where they page (`pageList`: not Browse rooms' filter roller, not the
    // Disc source dropdown they close).
    const move = (MOVES.includes(b) || ((b === 'l2' || b === 'r2') && pageList(this.S, this.A) !== null)) && !this.S.overlay;
    const before = move ? this.focusKey() : '';
    const was = cueSnap(this.S);
    this.cued = false;
    this.S.opt.flip = undefined;                                      // LR-13 (review F4): a flip's mark lasts one draw
    this.hoverFrom = null;                                            // CX-51 F1: a press takes a hover's move (its own cue)
    this.host.pressed?.(b);
    this.pressNow(b);
    if (move && !this.S.overlay && !this.cued && this.focusKey() !== before) { this.A.cue?.selection(); this.cued = true; }
    else this.cueAfter(was, b);
  }

  /** CX-51: whether a cue was already said during this press or tap (a setting changed: `toggled`). */
  private cued = false;

  /** CX-51: a setting or a switch changed -- its own cue, and no other for this press. */
  private toggled(): void {
    this.A.cue?.play?.('toggle');
    this.cued = true;
    this.hoverFrom = null;
  }

  /** CX-51 (CX.R19): the cue a press or a tap plays, from the state before it and now (`./sounds` `cueFor`). */
  private cueAfter(was: CueSnap, b: Button): void {
    if (this.cued) return;
    const cue = cueFor(was, cueSnap(this.S), b);
    if (cue) { this.A.cue?.play?.(cue); this.cued = true; this.hoverFrom = null; }
  }

  private pressNow(b: Button): void {
    const S = this.S;
    const A = this.A;
    // The mouse disclosure consumes controller actions until it is dismissed; never act on the page underneath.
    if (S.accountOpen) { if (b === 'circle') this.closeAccountMenu(); return; }
    if (S.overlay === 'extract') {
      // DX-3: the popover's grammar (`extractPress`): while it runs Circle cancels; on a refusal the D-pad moves between
      // its two buttons, Cross presses the focused one, Circle goes on from the disc (a disc refused: closes). OPTIONS is
      // not START here.
      const v = S.extract;
      if (v) {
        const r = extractPress(v, b);
        S.extract = r.view;
        if (r.act) A.disc.extractAct?.(r.act);
      }
      this.render();
      return;
    }
    if (S.overlay === 'launch') {
      // Circle is Back to the launcher: before the mount it cancels the hand-over; after a refusal it closes the screen.
      if (b === 'circle') { A.launch?.cancel(); A.disc.hold?.(false); S.overlay = null; S.start = 'idle'; S.launch.error = ''; this.nav?.release(); }
      this.render();
      return;
    }
    if (S.overlay === 'states') {
      if (b === 'up') S.states.row = Math.max(0, S.states.row - 1);
      else if (b === 'down') S.states.row = Math.min(2, S.states.row + 1);
      else if (b === 'cross') { this.flipState(S.states.row); return; }
      else if (b === 'circle') S.overlay = null;
      this.render();
      return;
    }
    if (S.overlay === 'confirm' && S.confirmKind === 'conflict') { this.pressConflict(b); this.render(); return; }
    if (S.overlay === 'confirm') {
      const decline = S.confirmKind === 'decline';
      if (S.confirmKind === 'xbox-pick' && (b === 'cross' || b === 'circle')) wrongPickAsked();   // XBOX-PICK-WRONG: once
      const last = S.confirmKind === 'signout' && A.session.signedIn() && A.session.forgets?.() ? 2 : 1;   // OT.R61: Forget this device
      if (b === 'up' || b === 'left') S.confirmRow = Math.max(0, S.confirmRow - 1);
      else if (b === 'down' || b === 'right') S.confirmRow = Math.min(last, S.confirmRow + 1);
      else if (b === 'cross' && S.confirmRow === 2 && last === 2) {
        S.overlay = null;
        if (!this.signOutLocked()) this.signOutNow(true);           // PERSONA-PERSIST (a): the cookie dropped, NO filed
      } else if (b === 'cross' && S.confirmRow === 1) {
        S.overlay = null;
        if (decline) A.session.signOut().then(() => { this.toast('Signed out'); this.render(); }, () => { this.render(); });
        else if (S.confirmKind === 'kept') this.forgetKept();
        else if (S.confirmKind === 'restore') this.binding()?.restoreDefaults();   // CX-14
        else if (S.confirmKind === 'loadout-leave') this.leaveLoadoutEditor();        // CX-LOADOUTS: the edits dropped
        else if (S.confirmKind === 'loadout-defaults') this.loadoutOutcome(this.A.loadouts?.defaults() ?? null);
        else if (S.confirmKind === 'persona-delete') this.deletePersona();             // CX-PERSONA
        else if (S.confirmKind === 'share-deploy') { this.start(true); return; }       // DSH-10 (Q11): deploy; the share ends
        else if (S.confirmKind === 'xbox-pick') this.toast(dropWrongPick());   // XBOX-PICK-WRONG
        else if (S.confirmKind === 'share-close') this.closeSendArea();                // the DSH-10 review's F2: the share ends
        else if (!this.signOutLocked()) this.signOutNow();          // OVERLAY-CONSOLE: a lock met while it was asked
      } else if (b === 'cross' || b === 'circle') S.overlay = decline ? 'agreement' : null;   // No, first and focused
      this.render();
      return;
    }
    if (S.overlay === 'agreement') {
      // The original's dlgUsagePolicy: LEFT / RIGHT between ACCEPT and DECLINE, UP / DOWN scroll the text; Circle is
      // Decline (the modern panel's Escape). OPTIONS is not read.
      if (S.ag.notice && (b === 'cross' || b === 'circle')) this.noticeAction(b === 'circle');
      else if (b === 'triangle' && A.session.agreement?.privacy && !S.ag.notice) this.togglePrivacy();   // R681: the privacy line
      else if (S.ag.view === 'privacy') {
        // R681 (the review of c8523cdb99, findings 1 and 2): over the privacy notice the agreement is not on screen, so
        // nothing accepts or declines it -- Cross and Circle (Escape) return to the agreement; the D-pad scrolls only.
        if (b === 'cross' || b === 'circle') this.togglePrivacy();
        else if (b === 'up') S.ag.scroll = Math.max(0, S.ag.scroll - AGREEMENT_SCROLL_STEP);
        else if (b === 'down') S.ag.scroll += AGREEMENT_SCROLL_STEP;
      }
      else if (b === 'left' || b === 'right') S.ag.row = b === 'left' ? 0 : 1;
      else if (b === 'up') S.ag.scroll = Math.max(0, S.ag.scroll - AGREEMENT_SCROLL_STEP);
      else if (b === 'down') S.ag.scroll += AGREEMENT_SCROLL_STEP;
      else if (b === 'circle' || (b === 'cross' && S.ag.row === 1)) {
        if (S.ag.usage) { S.overlay = null; void A.session.signOut(); }
        else this.askDecline();
      }
      else if (b === 'cross' && S.ag.usage) this.loadAgreement();
      else if (b === 'cross') {
        A.session.agreement?.accept(S.ag.text);
        if (!A.session.signedIn()) { this.render(); return; }
        S.overlay = null;
        this.toast(signedInWords(A.session.persona()));
        this.links?.offer();
      }
      this.render();
      return;
    }
    if (S.overlay === 'signedout') {
      // LR-12: Cross signs in as the persona signed out of (the sign-in, it chosen); Circle closes (MODAL-CLOSE, OT.R62).
      const name = S.signedOutAs ?? null;
      if (b === 'cross') {
        S.overlay = null;
        delete S.signedOutAs;
        this.openSignIn();
        const i = name ? cardNames(A).indexOf(name) : -1;
        if (i >= 0) S.si.persona = i;
      } else if (b === 'circle') { S.overlay = null; delete S.signedOutAs; }
      this.render();
      return;
    }
    if (S.overlay === 'linked') { A.linked?.press(b); return; }
    if (S.overlay === 'signin') { this.pressSignIn(b); return; }
    if (S.overlay === 'search') { this.pressSearch(b); return; }
    if (S.overlay === 'field') { this.pressField(b); this.render(); return; }     // CX-PERSONA: the Profile's field
    if (S.overlay === 'share') { this.pressShare(b); this.render(); return; }   // DSH-5: the sender's dialog
    if (S.overlay === 'install') {
      // Circle closes. Cross does not install: a pad press is not a user activation, so prompt() would fail. RB-45 (b):
      // where the dialog offers Copy launcher address, Cross is that copy (the clipboard decides; a refusal shows the
      // note with the address); where it installs, Cross says how on the legend's line.
      if (b === 'circle') S.overlay = null;
      else if (b === 'up' || b === 'down') this.host.scrollDialog?.(b === 'up' ? -1 : 1);
      else if (b === 'cross') {
        const surface = A.options.installSurface?.() ?? 'other';
        if (installCopyOffered(surface)) void copyLauncherAddress();
        else if (surface === 'chromium') this.legendError(INSTALL_POINTER_WORDS);
      }
      this.render();
      return;
    }
    if (S.overlay === 'news') {
      // The server's news (slice 2). CX-29: Circle closes it; the project's News page is not linked from here.
      if (b === 'circle') S.overlay = null;
      else if (b === 'up' || b === 'down') this.host.scrollDialog?.(b === 'up' ? -1 : 1);
      this.render();
      return;
    }
    if (S.overlay === 'viewer') {
      // CX-15: the pad goes to the viewer -- the D-pad walks its controls, Cross presses -- and Circle is Close. OPTIONS is
      // not the launcher's START while a replay plays.
      // RVK-B (LATER 966): an inner layer of the viewer (its keys list, `ReplayWatch`'s optional `back`) takes Circle first
      // (LUI-17: the replay menu before it). LUI-17 (RB.R9): Cross only on a focused control (the table's word), and the
      // pad map's presses -- START, L1 / R1, L2 / R2 -- through the handle's pad side.
      // LUI-20: the branch is `viewerPress` (above `handledKeys`), which the public replay page calls too
      viewerPress(A.replays.watching?.(), b, { close: () => { this.closeViewer(); } });
      this.render();
      return;
    }
    if (b === 'circle' && this.dropHeldStart()) { this.cue('back'); this.render(); return; }   // KEPT-DISC-WAIT
    // CX-12: L2 / R2 page the screen's list when it is taller than its pane (`pageList`, the host's `page`); where it fits,
    // or where they are the screen's own, the press goes on as before.
    if ((b === 'l2' || b === 'r2') && this.pageBy(b === 'l2' ? -1 : 1)) { this.render(); return; }
    // DS3-SXS: the Pressure controller setup's own presses (OPTIONS stays START there).
    if (S.screen === 'pressureSetup' && b !== 'options') { this.pressSetup(b); this.render(); return; }
    // CX-14: the mapping screen's own presses (OPTIONS stays START there, but not while a binding is listened for).
    if (S.screen === 'remap' && (b !== 'options' || this.remapListening())) { this.pressRemap(b); this.render(); return; }
    // CX-LOADOUTS: the loadouts screens' own presses (OPTIONS stays START there).
    if (S.screen === 'loadoutSides' && b !== 'options') {
      if (b === 'up') S.lo.row = Math.max(0, S.lo.row - 1);
      else if (b === 'down') S.lo.row = Math.min(1, S.lo.row + 1);
      else if (b === 'cross') this.doAct(loadoutSideItems(A)[S.lo.row]?.act);
      else if (b === 'circle') this.closeProfile(2);
      else if (b === 'triangle') this.account();
      this.render(); return;
    }
    if ((S.screen === 'loadouts' || S.screen === 'loadout') && b !== 'options') { this.pressLoadouts(b); this.render(); return; }
    // CX-PERSONA: the Profile's screens' own presses (OPTIONS stays START there).
    if ((S.screen === 'persona' || S.screen === 'personaEdit' || S.screen === 'personaNew' || S.screen === 'record') && b !== 'options') { this.pressProfile(b); this.render(); return; }
    // CX-LOBBIES: a room's and a game's detail and Custom matches (OPTIONS stays START there).
    if ((S.screen === 'room' || S.screen === 'game' || S.screen === 'custom') && b !== 'options') { this.pressLobbies(b); this.render(); return; }
    // CX-28: the Server screen (OPTIONS stays START there).
    if (S.screen === 'server' && b !== 'options') { this.pressServer(b); this.render(); return; }
    // B206 ML-2: the MODS screen (OPTIONS stays START there).
    if (S.screen === 'mods' && b !== 'options') { this.pressMods(b); this.render(); return; }
    // LUI-19: the match report (OPTIONS stays START there); on the Replays list Triangle opens it where the match is stored.
    if (S.screen === 'report' && b !== 'options') { this.pressReport(b); this.render(); return; }
    if (b === 'triangle' && S.screen === 'replays' && this.openReport()) { this.render(); return; }
    if (b === 'options') { this.start(); return; }
    // DSH-10: the send area's Triangle is its Stop, not the account (RB-27's map).
    if (S.screen === 'home' && S.chk.open && S.chk.send && !S.overlay) { this.pressCheck(b); this.render(); return; }
    // OVERLAY-CONSOLE: Circle at the top of the overlay's console (Home, nothing open over it) is the way back to the game.
    if (b === 'circle' && S.screen === 'home' && S.mode === 'overlay' && !S.src.open && !S.thm.open) { this.host.close?.(); return; }
    if (b === 'triangle' && S.screen !== 'rooms') { this.account(); this.render(); return; }
    if (S.screen === 'home' && S.chk.open) { this.pressCheck(b); this.render(); return; }   // LR-36: Play's launch check
    if (S.screen === 'home') {
      const cat = CATS[S.cat]!;
      const items = homeItems(cat.id, S, A);
      const it = S.item[S.cat] ?? 0;
      // CX-16: the source dropdown, opened by Square on the Disc action (the legend's "the screen's own" press; Left and
      // Right stay the crossbar's, the design's one axis per direction): Up / Down walk its two options, Cross picks one,
      // Circle or Square closes it; any other press closes it and does its own work.
      if (S.src.open) {
        if (b === 'up' || b === 'down') { S.src.row = Math.max(0, Math.min(sourceMenuRows(S, A) - 1, S.src.row + (b === 'up' ? -1 : 1))); this.render(); return; }   // DSH-11: SEND DISC the third
        if (b === 'cross' && S.src.row === SEND_MENU_ROW && sendInMenu(S, A)) { this.openSendArea(true); this.render(); return; }   // DSH-11
        if (b === 'cross') { this.pickSource(S.src.row, S.input === 'pointer' || this.keyGesture); this.render(); return; }
        S.src.open = false;
        if (b === 'circle' || b === 'square') { this.cue('close'); this.render(); return; }   // LR-37 (2)
      }
      // LR-13 (LR.R16 (2)): the theme drop-up over Settings' Theme item: Up / Down walk it (the ends kept), Cross applies
      // the theme, Circle closes it; any other press closes it and does its own work.
      if (S.thm.open) {
        const n = themePicks(A).length;
        if (b === 'up' || b === 'down') { S.thm.row = Math.max(0, Math.min(n - 1, S.thm.row + (b === 'up' ? -1 : 1))); this.render(); return; }
        if (b === 'cross') { this.pickTheme(S.thm.row); this.render(); return; }
        S.thm.open = false;
        if (b === 'circle') { this.cue('close'); this.render(); return; }
      }
      // LP.R13: every Home category input stops at the ends. Nested Settings tabs keep their existing wrap.
      const cat0 = S.cat;
      if (b === 'left') S.cat = Math.max(0, S.cat - 1);
      else if (b === 'right') S.cat = Math.min(CATS.length - 1, S.cat + 1);
      else if (b === 'l1') S.cat = Math.max(0, S.cat - 1);
      else if (b === 'r1') S.cat = Math.min(CATS.length - 1, S.cat + 1);
      // The owner, 2026-11-19: "remove github and discord from the selection for controller" -- the pad walks only the
      // rows before the community links (`padRows`): Down stops at the last of them; from a link the pointer focused, Up
      // goes back to that last row (never onto the other link) and Down keeps the place.
      else if (b === 'up') S.item[S.cat] = it >= padRows(items) ? padRows(items) - 1 : Math.max(0, it - 1);
      else if (b === 'down') S.item[S.cat] = Math.max(it, Math.min(padRows(items) - 1, it + 1));
      else if (b === 'cross') this.doAct(items[it]?.act);
      else if (b === 'square' && items[it]?.source) this.toggleSource();
      // LR-23: on the launcher page the disc's source is the legend chip's cog; Square on Play opens it (the legend names it).
      else if (b === 'square' && items[it]?.act === 'play' && deployChecks(S, A)[0]?.source) this.toggleSource();
      else if (b === 'square' && cat.id === 'replays') this.doAct(items[0]?.act);
      // none when nothing moved (an end clamped; LR.R3: the rail's bump is the end's only feedback)
      if ((b === 'left' || b === 'right' || b === 'l1' || b === 'r1') && S.cat !== cat0) this.host.announce(CATS[S.cat]!.label);
    } else if (S.screen === 'rooms') {
      const n = browseRows(S, A).length;                               // LR-37 (9): the classic rooms, then the custom matches
      if (b === 'up') S.rooms.row = Math.max(0, S.rooms.row - 1);
      else if (b === 'down') S.rooms.row = Math.max(0, Math.min(n - 1, S.rooms.row + 1));
      else if (b === 'cross') this.roomPick();
      else if (b === 'circle') { S.screen = 'home'; S.cat = Math.max(0, CATS.findIndex((c) => c.id === 'online')); }
      // Said once the list has answered: an outcome in the past tense, a failure on the legend's warn line (errors are not
      // toasts: the design export's Toast page, `components/Toast/README.md`, not a file of this repository).
      else if (b === 'square') this.refreshBrowse();                   // LR2 review F2: what the filter shows
      else if (b === 'l1') this.clearTarget();                         // CX-LOBBIES: Clear target (Cross opens the row)
      // LUI-9: the filter is in Search and filter (Triangle; L1 / R1 there, `pressSearch`); L2 / R2 are free here (LUI-12).
      // LR-37 (9): Left / Right step the left column's ALL / CLASSIC / CUSTOM (the ends kept), the focus to the list's top.
      else if (b === 'left' || b === 'right') this.roomKind(S.rooms.kind + (b === 'left' ? -1 : 1));
      else if (b === 'triangle') this.openSearch();                    // LUI-9: Search and filter, with or without a name search
    } else if (S.screen === 'replays') {
      // The replays list: a pushed Profile screen; its empty/status action keeps sign-in and recovery reachable.
      // RV-4 on the release path (the sprint 39 close review's item 1): the down press on the last row, while the server
      // has a page after the rows read, asks for it (`replaysMore`). Only the list's own next page: no shoulder page
      // jumps (long-list paging by L2/R2 is the console plan's CX-12).
      const n = replayRows(A).length;
      if (b === 'up') S.rp.row = Math.max(0, S.rp.row - 1);
      else if (b === 'down') { if (!(S.rp.row >= n - 1 && this.replaysMore())) S.rp.row = Math.max(0, Math.min(n - 1, S.rp.row + 1)); }
      else if (b === 'circle') this.closeProfile(1);
      else if (b === 'square') this.doAct('refresh-replays');
      else if (b === 'cross' && n === 0) this.doAct(replayStatus(A)?.act);
      else if (b === 'cross' && n > 0) {
        // OVERLAY-CONSOLE (MU2-7's review F1): in a running round under the overlay Watch waits (the round keeps the disc
        // readers), said in the Replays section's words.
        if (roundRunning(S)) this.legendError(REPLAY_ROUND_WORDS);
        else if (A.disc.checking?.()) this.legendError(`${DEPLOY_NEED_LINES[A.disc.state() === 'reading' ? 'reading' : 'checking']}.`);   // KEPT-DISC-WAIT
        else if (A.disc.state() !== 'ready') this.legendError('Watching a replay needs your disc: Cross on Play, or the disc mark.');   // LR-24: the way now
        else this.watch();                                         // CX-15: the viewer over the page
      }
    } else if (S.screen === 'options') {
      const o = S.opt;
      const cats = optCategories(S, A);
      const rows = optRowsNow(S, A);
      if (o.panel) {
        // LR-13 (LR.R16 (2)): the pushed "Theme & background" panel -- Up / Down walk it, Cross picks, Circle (or Left) goes
        // back to the tab on its link row; L1 / R1 stay on it (no tabs there).
        o.row = Math.max(0, Math.min(o.row, rows.length - 1));        // LATER 1795 review F6: a panel that shrank (Import's Apply)
        if (b === 'up') o.row = Math.max(0, o.row - 1);
        else if (b === 'down') o.row = Math.min(rows.length - 1, o.row + 1);
        else if (b === 'cross') this.optAction();
        else if (o.panel === 'map-brightness' && (b === 'left' || b === 'right') && rows[o.row]?.values) this.optStep(b === 'left' ? -1 : 1);   // LATER 1913: a valued panel row steps
        else if (o.panel === 'map-brightness' && b === 'square' && canResetRow(rows[o.row], this.A.session.signedIn())) { const r = rows[o.row]!, had = A.options.value(r.id); A.options.reset(r.id); if (A.options.value(r.id) !== had) this.toggled(); this.toast(r.label + ' reset to ' + r.values![r.def ?? 0]); }   // LATER 1913 (the review's F2: as any row's Square)
        else if (b === 'circle' || b === 'left') {
          const link = PANEL_LINK_ROW[o.panel];                         // LATER 1795: back on the row that pushed it
          delete o.panel;
          o.zone = 'rows';
          o.row = Math.max(0, (cats[o.cat]?.rows ?? []).findIndex((r) => r.id === link));
          this.cue('back');                                           // LR-37 (2): out of a pushed panel
        }
      }
      else if (b === 'l1' || b === 'r1') {
        const shown = optTabs(S, A);
        const at = Math.max(0, shown.findIndex((c) => c.id === cats[o.cat]?.id));
        const next = shown[(at + (b === 'l1' ? shown.length - 1 : 1)) % shown.length];
        if (next) o.cat = Math.max(0, cats.findIndex((c) => c.id === next.id));
        o.row = 0;
      }
      else if (o.zone === 'cats') {
        const shown = optTabs(S, A);
        const atTab = Math.max(0, shown.findIndex((c) => c.id === cats[o.cat]?.id));
        if (b === 'up' || b === 'down') {
          const i = b === 'up' ? Math.max(0, atTab - 1) : Math.min(shown.length - 1, atTab + 1);
          const next = shown[i];
          if (next) o.cat = Math.max(0, cats.findIndex((c) => c.id === next.id));
        }
        else if (b === 'right' || b === 'cross') { o.zone = 'rows'; o.row = 0; }
        else if (b === 'circle') {
          // LUI-2 (LUI.R7): back on the Settings column's item that opens this tab (each tab has one), else its first.
          const at = Math.max(0, CATS.findIndex((c) => c.id === 'options'));
          S.screen = 'home'; S.cat = at;
          const cur = cats[o.cat];
          S.item[at] = Math.max(0, homeItems('options', S, A).findIndex((x) => x.act === `opt:${cur?.id ?? ''}`));
        }
      } else {
        const row = rows[o.row];
        if (b === 'up') o.row = Math.max(0, o.row - 1);
        else if (b === 'down') o.row = Math.min(rows.length - 1, o.row + 1);
        else if (b === 'left' || b === 'right') { if (row?.values) this.optStep(b === 'left' ? -1 : 1); else if (b === 'left') o.zone = 'cats'; }
        else if (b === 'cross') { if (row?.action) this.optAction(); else if (isToggleRow(row)) this.optFlip(); }   // LR-13: Cross flips a toggle
        else if (b === 'square') {
          if (canResetRow(row, this.A.session.signedIn())) {      // a row with no default has nothing to reset to (the legend reads the same rule)
            const had = A.options.value(row.id);
            A.options.reset(row.id);
            if (A.options.value(row.id) !== had) this.toggled();          // LR-37 (2): a setting changed, its cue
            if (row.id === 'uiscale') this.host.fit();
            this.toast(row.label + ' reset to ' + row.values[row.def ?? 0]);
          }
        } else if (b === 'circle') { o.zone = 'cats'; this.cue('back'); }   // LR-37 (2): back to the tabs
      }
    }
    this.render();
  }

  /** CX-28: the Server screen. Up / Down walk its rows, Cross does the row, Square refreshes, Circle returns to Play online on the Server row. */
  private pressServer(b: Button): void {
    const S = this.S;
    const items = serverItems(this.A);
    // LUI-6: on the announcement card (the last stop) Up / Down and L2 / R2 scroll the card first; at its top Up moves on.
    if (S.sv.row >= items.length && (b === 'up' || b === 'down' || b === 'l2' || b === 'r2')) {
      const dir = b === 'up' || b === 'l2' ? -1 : 1;
      if (!this.host.scrollCard?.(dir) && b === 'up') S.sv.row = Math.max(0, items.length - 1);
      return;
    }
    if (b === 'up') S.sv.row = Math.max(0, S.sv.row - 1);
    else if (b === 'down') S.sv.row = Math.max(0, Math.min(serverRowCount(this.A) - 1, S.sv.row + 1));   // LUI-6: down to the announcement
    else if (b === 'cross') this.doAct(items[S.sv.row]?.act);
    else if (b === 'square') this.doAct('refresh-server');
    else if (b === 'circle') this.closeServer();
    else if (b === 'triangle') this.account();
  }

  /**
   * LUI-19: the focused replay's stored match opened as its report (`./render/report`), on its first player; false where
   * the replay has none (Triangle is then the account, as before).
   */
  private openReport(): boolean {
    const S = this.S;
    const id = replayMatchOf(S, this.A);
    if (id === null || !this.A.matchReport) return false;
    S.screen = 'report';
    S.rp = { ...S.rp, match: id, prow: 0 };
    this.A.matchReport.open(id);
    return true;
  }

  /** LUI-19: the match report. Up / Down walk its players, Circle returns to the Replays list on its replay, Triangle the account. */
  private pressReport(b: Button): void {
    const S = this.S;
    const n = reportRowCount(S, this.A);
    const at = S.rp.prow ?? 0;
    if (b === 'up') S.rp = { ...S.rp, prow: Math.max(0, at - 1) };
    else if (b === 'down') S.rp = { ...S.rp, prow: Math.max(0, Math.min(n - 1, at + 1)) };
    else if (b === 'circle') { S.screen = 'replays'; S.rp = { row: S.rp.row, watching: S.rp.watching }; }
    else if (b === 'triangle') this.account();
  }

  /**
   * B206 ML-2 (ML.R6): the MODS screen. Up / Down walk its rows; on the drop zone Cross opens the file picker (a pad
   * cannot drop; RB-5: a pad's press is no user activation, so it says how on the legend's line); on the texture selector
   * Left / Right (and Cross) step Original and the installed texture packs; on a pack Cross switches it, Square asks and
   * a second Square removes it (RB-5), Left / Right move a data mod up or down the order; Circle returns to Experiments on
   * the Mods row.
   */
  private pressMods(b: Button): void {
    const S = this.S;
    const m = this.A.mods;
    const n = modsRowCount(this.A);
    const asked = this.removeAsk;
    this.removeAsk = null;                                            // RB-5: any other press forgets the ask
    if (b === 'up') { S.md.row = Math.max(0, S.md.row - 1); return; }
    if (b === 'down') { S.md.row = Math.max(0, Math.min(n - 1, S.md.row + 1)); return; }
    if (b === 'circle') { this.closeMods(); return; }
    if (b === 'triangle') { this.account(); return; }
    if (!m) return;
    const v = m.view();
    if (S.md.row === MODS_DROP_ROW) {
      if (b === 'cross') { if (this.gesture()) m.choose(); else this.legendError(MODS_CHOOSER_POINTER_WORDS); }   // RB-5
      return;
    }
    if (S.md.row === MODS_TEXTURE_ROW) {
      if (b !== 'left' && b !== 'right' && b !== 'cross') return;
      const at = Math.max(0, v.textures.findIndex((t) => t.id === v.texture));
      const next = v.textures[(at + (b === 'left' ? -1 : 1) + v.textures.length) % Math.max(1, v.textures.length)];
      if (next && next.id !== v.texture) m.setTexture(next.id);
      return;
    }
    if (S.md.row === modsTestHdRow(v)) { if (b === 'cross') m.addTestHdPack?.(); return; }   // TEST_HD_PACK_BUTTON_ADAPTATION (ML-12)
    const row = v.rows[S.md.row - MODS_FIRST_PACK_ROW];
    if (!row) return;
    if (b === 'cross' && row.on !== null) m.toggle(row.id);
    else if (b === 'square') {
      // RB-5: Square asks first (the toast); the next Square on the same pack removes it.
      if (asked === row.id) m.remove(row.id);
      else { this.removeAsk = row.id; this.toast(modsRemoveAsk(row.name)); }
    }
    else if ((b === 'left' && row.up) || (b === 'right' && row.down)) m.move(row.id, b === 'left' ? -1 : 1);
  }

  /** Circle on the MODS screen: Experiments, on the Mods row. */
  private closeMods(): void {
    const S = this.S;
    const at = Math.max(0, CATS.findIndex((c) => c.id === 'experiments'));
    const i = homeItems('experiments', S, this.A).findIndex((x) => x.act === 'mods');
    S.screen = 'home';
    S.cat = at;
    if (i >= 0) S.item[at] = i;
  }

  /**
   * Circle on the Server status screen: back to the category it was opened from (LUI-6, LUI.R5; the label is `./routes`
   * `launcherBackLabel`'s), on its Server status row where that category lists one (Online), else where it stood. Was
   * (LR-13): Home when opened from Home, otherwise always Play online.
   */
  private closeServer(): void {
    const S = this.S;
    const i = homeItems(CATS[S.cat]?.id ?? 'home', S, this.A).findIndex((x) => x.act === 'server');
    S.screen = 'home';
    if (i >= 0) S.item[S.cat] = i;
  }

  /**
   * CX-12: moves the focused row of the screen's list a page (`d` -1 up, +1 down: the pane's height in rows), clamped at
   * the ends. Answers whether the list pages here -- it is the screen's and taller than its pane -- whether or not the
   * focus moved (at an end it stays).
   */
  private pageBy(d: -1 | 1): boolean {
    const list = pageList(this.S, this.A);
    const rows = list ? this.host.page?.() ?? null : null;
    if (!list || !rows || rows < 1) return false;
    list.set(Math.max(0, Math.min(list.count - 1, list.at + d * rows)));
    return true;
  }

  /** A pad's press (the poll): pad mode, and in the sign-in dialog the focus back on the on-screen keyboard. */
  padPress(b: Button): void {
    this.S.input = 'pad';
    if (this.S.overlay === 'signin') this.S.si.typing = false;
    if (this.S.overlay === 'search') this.S.q.typing = false;
    if (this.S.overlay === 'field') this.S.fd.typing = false;
    this.press(b);
  }

  private editSelectedCard(): void {
    if (!this.A.profile || !this.A.card.namesAt || this.S.si.busy) return;
    const slot = this.S.si.slot ?? this.A.card.slot();
    this.S.overlay = null;
    this.S.si = this.freshSignIn();
    this.openPersona(slot === 2 ? 2 : 1);
  }

  pressSignIn(b: Button): void {
    const S = this.S;
    const si = S.si;
    if (si.busy && !(si.checking && b === 'circle')) return;
    if (b === 'circle') { S.overlay = null; this.render(); return; }
    if (waysOf(this.A)?.passwordsOff) return;                          // PSYNC-2: the sheet has words and Close alone
    const tools = si.zone === 'personas' && this.A.linked?.enabled;
    const sources = this.A.card.namesAt && this.A.linked?.enabled;
    if (tools && b === 'square') { this.links?.recover(); return; }
    if (tools && b === 'triangle' && this.A.profile && sources) { this.editSelectedCard(); this.render(); return; }
    if (this.A.linked?.cardProfile(this.A, si)) {
      if (b === 'cross' || b === 'r2' || b === 'options') { this.siSubmit(); return; }
      if (b !== 'l1' && b !== 'r1' && b !== 'left' && b !== 'right') return;
      si.zone = 'personas';
    }
    if ((b === 'l1' && !sources) || (b === 'options' && tools && this.remembers())) {
      if (this.remembers()) { si.remember = !si.remember; this.A.session.rememberChosen?.(si.remember); this.toggled(); }
    }
    else if ((b === 'r1' || b === 'l1') && this.A.card.namesAt) {
      const slot = si.slot ?? this.A.card.slot();
      if (slot === (b === 'r1' ? 2 : 1) && this.A.linked?.connected) this.links?.open();
      else this.openPassword(slot === 1 ? 2 : 1);
    }
    else if (b === 'square') this.siDelete();
    else if (b === 'triangle') this.siType(' ');
    else if (b === 'l2') si.shift = !si.shift;
    else if (b === 'r2' || b === 'options') { this.siSubmit(); if (si.busy) return; }
    else if (si.zone === 'personas') {
      if (b === 'left' || b === 'right') this.selectSignInProfile(si.persona + (b === 'left' ? -1 : 1));
      else if (b === 'down' || b === 'cross') {
        si.zone = 'keys'; si.kr = 0; si.kc = 0;
        si.target = si.persona >= this.another() && this.A.data !== 'sample' ? 'name' : 'password';
      }
    } else if (b === 'up' && si.kr === 0) si.zone = 'personas';
    else if (b === 'cross') { this.siKey(si.kr, si.kc); if (si.busy) return; }
    else oskStep(si, b);
    this.render();
  }

  /* ---------- the pointer: a click does the verb (the prototype's click handler) ---------- */

  /** A click on a `[data-act]` control. `d` is its dataset. Answers whether the event should stop propagating. */
  pointer(act: string, d: DOMStringMap, isAction = false): boolean {
    this.S.opt.flip = undefined;                                      // LR-13 (review F4): a flip's mark lasts one draw
    // CX-51: a tap plays the cue a press would. A legend prompt is a press (`press` plays its own cue).
    if (act === 'signin-card' && this.S.overlay === 'signin' && !this.S.si.busy) { this.openPassword(d.i === '2' ? 2 : 1); this.render(); return true; }
    if (this.links?.pointer(act, d)) return true;
    if (act === 'edit-card' && this.S.overlay === 'signin') { this.editSelectedCard(); this.render(); return true; }
    if (act === 'press') return this.pointerNow(act, d, isAction);
    const was = cueSnap(this.S);
    // CX-51 (the owner, 2026-10-21: "make mouse clicks trigger the same audio effects as controller on launcher as
    // well"): a tap that moves the focus is the pad's move and then its verb -- the move's cue (`press`) when the verb
    // said none of its own (a nested `press` or `toggled` sets `cued`). Not a move: the source dropdown opening or
    // closing (the pad's Square and Cross there are silent; another option picked is the move to it), the account's
    // jump to Profile (Triangle's, silent) and a room filter (L2 / R2's roller, silent: no tab sound, CX.R12).
    // The review's F1: in pointer mode the page's `mouseover` moved the focus before the click (`hover`, silent); the
    // click carries that move, while the focus is still where the hover left it (the re-review's L1: a page changed since
    // -- the browser's Back, an adapter's answer -- drops it). F2: a click on the Home item already focused moves
    // nothing, whatever its act does then (Cross on the focused Memory card jumps to Profile in silence on the pad); the
    // re-review's L2: only the item -- another tap that changes the focus (the current Settings tab from a row below it
    // puts the focus on its first row) is a move.
    const before = this.focusKey(false);
    const hovered = this.hoverFrom !== null && this.hoverFrom !== before && this.hoverTo === before;
    this.hoverFrom = null;
    const onItem = act === 'item' && this.S.screen === 'home' && (this.S.item[this.S.cat] ?? 0) === Number(d.i);
    const srcRow = this.S.src.open ? this.S.src.row : -1;
    this.cued = false;
    const done = this.pointerNow(act, d, isAction);
    // The batch review's F2: `done` says whether to stop the event, not whether the tap acted; the cue follows the state.
    this.cueAfter(was, 'cross');
    const moved = hovered || (this.focusKey(false) !== before && !onItem)
      || (act === 'srcopt' && srcRow >= 0 && Number(d.i) !== srcRow);
    if (!this.cued && moved && !was.overlay && !this.S.overlay && act !== 'account' && act !== 'filter') {
      this.A.cue?.selection();
      this.cued = true;
    }
    return done;
  }

  /** CX-51 (the review's F1): the focus before the first silent hover move since the last press or tap; null for none. */
  private hoverFrom: string | null = null;

  /** CX-51 (the re-review's L1): where the last silent hover move left the focus; a tap carries the move only from there. */
  private hoverTo: string | null = null;

  private pointerNow(act: string, d: DOMStringMap, isAction = false): boolean {
    const S = this.S;
    const A = this.A;
    const i = Number(d.i);
    // CX-15: under the viewer only the legend's prompts are read (its own controls are its own).
    if (S.overlay === 'viewer' && act !== 'press') return false;
    // DX-3: under the extraction's popover, its own buttons (`extract`, by row) and the prompts; nothing behind it.
    if (S.overlay === 'extract') {
      if (act === 'extract' && S.extract) { S.extract = { ...S.extract, row: i === 1 ? 1 : 0 }; this.press('cross'); }
      else if (act === 'press') this.press(d.b as Button);
      return false;
    }
    // RB-45 (b): the Install dialog's Copy button is a Cross press whose click `onInstallClick` (`./input`, in capture)
    // has already copied; the press would copy a second time.
    if (S.overlay === 'install' && act === 'press' && d.pwaCopy !== undefined) { this.render(); return false; }
    // DSH-5: under the sender's dialog, its buttons (`sharesend`, by index) and the prompts; nothing behind it.
    if (S.overlay === 'share') {
      if (act === 'sharesend') { S.snd.row = i; this.shareSendAct(i, true); this.render(); }
      else if (act === 'press') this.press(d.b as Button);
      return false;
    }
    // LR-12: under the Signed out screen, its one target (a click is Cross) and the prompts; nothing behind it.
    if (S.overlay === 'signedout') {
      if (act === 'signedout') this.press('cross');
      else if (act === 'press') this.press(d.b as Button);
      return false;
    }
    if (act === 'states') { if (A.states) S.overlay = S.overlay === 'states' ? null : 'states'; }
    else if (act === 'account') { if (S.overlay) return false; this.account(); }
    else if (act === 'cat') S.cat = i;
    else if (act === 'accountmenu') { this.toggleAccountMenu(); return false; }
    else if (act === 'profileitem') { if (S.overlay) return false; S.accountOpen = false; this.doAct(accountItems(S, A)[i]?.act); }
    else if (act === 'loside') { S.lo.row = i; this.doAct(loadoutSideItems(A)[i]?.act); }
    else if (act === 'item') {
      // LR-13: a click on the Theme item opens and closes its drop-up; on another item it closes.
      const same = S.item[S.cat] === i;
      S.item[S.cat] = i; S.src.open = false;
      S.chk.open = false;                                             // LR-36: a Home item clicked behind the panel shuts it (Play opens it again)
      const it = homeItems(CATS[S.cat]!.id, S, A)[i];
      if (S.thm.open && !(same && it?.act === 'themes')) S.thm.open = false;
      this.doAct(it?.act);
    }
    else if (act === 'themeopt') { if (S.screen !== 'home' || S.overlay || !S.thm.open) return false; S.thm.row = i; this.pickTheme(i); }   // LR-13
    // LR-36: a row of Play's launch check -- its click focuses it and is its Cross (the disc's chooser in the click's own event).
    // Setup onboarding (ZjCZXTTW): a source on the launch check's Disc row -- the row focused, then the source menu's option.
    else if (act === 'chksrc') { if (S.screen !== 'home' || S.overlay || !S.chk.open || S.chk.share || S.chk.send || !(i >= 0 && i < DISC_SOURCES.length)) return false; S.chk.row = LAUNCH_DISC_ROW; this.pickSource(i); }
    else if (act === 'chkrow') { if (S.screen !== 'home' || S.overlay || !S.chk.open || S.chk.share || S.chk.send || !(i >= 0 && i < launchCheckRows(A))) return false; S.chk.row = i; this.checkAct(i, true); }
    // DSH-10: the send area's buttons -- Copy link, a request's Yes and No (by its id), Stop; each focuses its target.
    else if (act === 'sendcopy' || act === 'sendyes' || act === 'sendno' || act === 'sendstop') {
      if (S.screen !== 'home' || S.overlay || !S.chk.open || !S.chk.send) return false;
      const id = d.id ?? '';
      if (act === 'sendcopy') { S.chk.at = 'link'; this.copySendLink(); }
      else if (act === 'sendyes') { S.chk.at = `req:${id}`; A.discShare?.approveReq?.(id); }
      else if (act === 'sendno') { S.chk.at = `req:${id}`; A.discShare?.declineReq?.(id); }
      else { S.chk.at = 'active'; A.discShare?.stopActive?.(); }
    }
    // DSH-5: the share area's Try again (its failed phase).
    else if (act === 'sharerx') { const ph = A.discShare?.receiver().phase; if (S.screen !== 'home' || S.overlay || !S.chk.share || (ph !== 'failed' && ph !== 'declined')) return false; A.discShare!.request(); }
    // LATER 291: the phone row is an anchor. Move the focus and let the click follow the href — do not also open it.
    // GitHub's row beside it (the owner, 2026-11-12) the same.
    else if (act === 'discord' || act === 'github') {
      if (S.screen !== 'home' || S.overlay) return false;
      S.item[S.cat] = i;
      S.src.open = false;
      return false;
    }
    else if (act === 'filter') { S.rooms.filter = i; S.rooms.row = 0; }
    else if (act === 'roomkind') { if (S.screen !== 'rooms' || S.overlay) return false; this.roomKind(i); }   // LR-37 (9)
    else if (act === 'replay') { S.rp.row = i; this.press('cross'); return false; }
    else if (act === 'replay-report') { if (S.screen === 'replays' && !S.overlay) { S.rp.row = i; this.press('triangle'); } return false; }   // LUI-19
    else if (act === 'report-player') { if (S.screen === 'report' && !S.overlay) S.rp = { ...S.rp, prow: i }; }   // LUI-19: focus only
    else if (act === 'replay-status') { if (S.screen === 'replays' && !S.overlay) this.press('cross'); return false; }
    else if (act === 'replays-more') { if (S.screen === 'replays' && !S.overlay) this.replaysMore(); }
    else if (act === 'search') this.openSearch();
    else if (act === 'qkey') { S.q.kr = Number(d.r); S.q.kc = Number(d.c); this.qKey(S.q.kr, S.q.kc); }
    else if (act === 'room') { S.rooms.row = i; this.roomPick(); }
    else if (act === 'optcat') {
      const cats = optCategories(S, A);
      const at = d.cat ? cats.findIndex((c) => c.id === d.cat) : i;
      if (at >= 0) { S.opt.cat = at; S.opt.row = 0; S.opt.zone = 'rows'; }
    }
    else if (act === 'optrow') { S.opt.zone = 'rows'; S.opt.row = i; if (isAction) this.optAction(); }
    else if (act === 'optstep') { S.opt.zone = 'rows'; S.opt.row = i; this.optStep(Number(d.d)); this.render(); return true; }
    else if (act === 'remaprow') {
      // CX-14: a row's click focuses it and does its Cross; not while a binding is listened for (the legend's Circle
      // prompt cancels then) or with a dialog over it.
      if (S.screen !== 'remap' || S.overlay || this.remapListening()) return false;
      S.rm.row = i;
      this.remapAct();
    }
    else if (act === 'remapslot') {
      // BIND-COLUMN: a slot's click focuses its row and that slot, and listens for it (as Cross on it).
      if (S.screen !== 'remap' || S.overlay || this.remapListening()) return false;
      S.rm.row = i; S.rm.col = Number(d.c) === 1 ? 1 : 0;
      this.remapAct();
    }
    // DS3-SXS: a step's click focuses it; the Connect button's is Connect (a click is a user gesture).
    else if (act === 'pssrow') { if (S.screen !== 'pressureSetup' || S.overlay) return false; S.ps.row = i; }
    else if (act === 'pssconnect') { if (S.screen !== 'pressureSetup' || S.overlay) return false; S.ps.row = PRESSURE_SETUP_CONNECT_ROW; this.setupConnect(); }
    // OT.R177: a click on a split stop sets it; Reset to PS2 restores the original's.
    else if (act === 'pssplit') { if (S.screen !== 'pressureSetup' || S.overlay) return false; S.ps.row = PRESSURE_SETUP_TEST_ROW; setControllerStanceSplit(Number(d.v) / 100); }
    else if (act === 'pssreset') { if (S.screen !== 'pressureSetup' || S.overlay) return false; S.ps.row = PRESSURE_SETUP_TEST_ROW; resetControllerStanceSplit(); }
    else if (act === 'remapstep') {
      if (S.screen !== 'remap' || S.overlay || this.remapListening()) return false;
      S.rm.row = i; this.remapStep(Number(d.d)); this.render(); return true;
    }
    else if (act === 'remappad') {
      // LATER 380: a button clicked on the drawing focuses the row it drives (the action's, then a bind's).
      const m = this.binding();
      if (!m || S.overlay || this.remapListening() || m.teachState()) return false;
      // WM-9: on a pad of another layout not yet taught no row is drawn to focus; the click begins its pass, said.
      if (m.raw && m.teachable() && !m.usable()) { this.lockedListen(m, ''); this.render(); return true; }
      const row = rowOfPhysical(m, Number(d.p));
      if (row < 0) return false;
      S.rm.row = row; this.render(); return true;
    }
    else if (act === 'teachstart' || act === 'teachskip' || act === 'teachnext') {
      const m = this.binding();
      if (!m || S.overlay) return false;
      // LATER 2019: Skip leaves the whole pass (the old Not now and Skip are one); Next passes a step that may be skipped.
      if (act === 'teachstart') { this.S.rm.teachDeclined = false; m.teach(); } else if (act === 'teachskip') m.skipPass(); else m.skipStep();
      this.render(); return true;
    }
    // CX-LOADOUTS (CX.R6: touch and mouse are release inputs too): a list row's click is its Cross; an editor row's click
    // focuses it (Save's saves); a roller's step mark steps it.
    else if (act === 'lorow') { if (S.screen !== 'loadouts' || S.overlay) return false; S.lo.row = i; this.press('cross'); return false; }
    else if (act === 'loedit') {
      if (S.screen !== 'loadout' || S.overlay) return false;
      S.lo.edit = i;
      if (i === LOADOUT_SAVE_ROW) { this.press('cross'); return false; }
    }
    else if (act === 'lostep') {
      if (S.screen !== 'loadout' || S.overlay) return false;
      S.lo.edit = i; this.A.loadouts?.step(i, Number(d.d) < 0 ? -1 : 1); this.render(); return true;
    }
    // CX-PERSONA (CX.R6): a list row's click is its Cross; an editor row's too (the gender's step marks step it); a record
    // line's focuses it; the field's keys are its keyboard's.
    else if (act === 'pfrow') { if (S.screen !== 'persona' || S.overlay) return false; S.pf.row = i; this.press('cross'); return false; }
    else if (act === 'pfedit') { if (S.screen !== 'personaEdit' || S.overlay) return false; S.pf.edit = i; this.press('cross'); return false; }
    else if (act === 'pfstep') { if (S.screen !== 'personaEdit' || S.overlay) return false; S.pf.edit = i; this.press(Number(d.d) < 0 ? 'left' : 'right'); return true; }
    else if (act === 'pfnew') { if (S.screen !== 'personaNew' || S.overlay) return false; S.pf.nw.row = i; this.press('cross'); return false; }
    else if (act === 'pfnewstep') { if (S.screen !== 'personaNew' || S.overlay) return false; S.pf.nw.row = i; this.press(Number(d.d) < 0 ? 'left' : 'right'); return true; }
    else if (act === 'pfrec') { if (S.screen !== 'record' || S.overlay) return false; S.pf.rec = i; }
    // LUI-14 (finding C, CX.R6): the record card Refresh and a refused block are its Square; the signed-out block its Cross.
    else if (act === 'pfrefresh') { if (S.screen !== 'record' || S.overlay) return false; this.press('square'); return false; }
    else if (act === 'pfsignin') { if (S.screen !== 'record' || S.overlay) return false; this.press('cross'); return false; }
    // CX-LOBBIES (CX.R6): a room's or Custom matches' row's click is its Cross; a game's lines are read only (a click focuses).
    else if (act === 'lbrow') { if (S.screen !== 'room' || S.overlay) return false; S.lb.row = i; this.press('cross'); return false; }
    else if (act === 'lbtab') { if (S.screen !== 'room' || S.overlay) return false; S.lb.row = roomTabRows(this.A, S.lb.room, i)[0]; }   // LUI-9
    else if (act === 'lbgame') { if (S.screen !== 'game' || S.overlay) return false; S.lb.grow = i; }
    else if (act === 'lbcustom') { if (S.screen !== 'custom' || S.overlay) return false; S.lb.crow = i; this.press('cross'); return false; }
    else if (act === 'svrow') { if (S.screen !== 'server' || S.overlay) return false; S.sv.row = i; this.press('cross'); return false; }
    // B206 ML-2 (CX.R6): a MODS row's click is its Cross; the selector's step marks step it; a pack's Remove removes it.
    else if (act === 'mdrow') { if (S.screen !== 'mods' || S.overlay) return false; S.md.row = i; this.press('cross'); return false; }
    else if (act === 'mdstep') { if (S.screen !== 'mods' || S.overlay) return false; S.md.row = i; this.press(Number(d.d) < 0 ? 'left' : 'right'); return true; }
    else if (act === 'mdremove') { if (S.screen !== 'mods' || S.overlay) return false; S.md.row = i; this.press('square'); return false; }
    else if (act === 'fkey') { if (S.overlay !== 'field') return false; S.fd.kr = Number(d.r); S.fd.kc = Number(d.c); this.fKey(S.fd.kr, S.fd.kc); }
    else if (act === 'press') {
      // LATER 380 (#491's re-read, 1): during the pass the screen's Back and the overlay's close are its Skip (LATER 2019:
      // the whole pass left, as Circle is).
      const pass = S.screen === 'remap' && d.b === 'circle' ? this.binding() : null;
      if (pass?.teachState()) { pass.skipPass(); this.render(); return false; }
      // Header Back is Circle, except on a Settings tab: Circle there only focuses the tabs, and the button
      // should leave the page in one click.
      if (d.fk === 'back' && S.screen === 'options' && S.opt.zone === 'rows' && !S.opt.panel) S.opt.zone = 'cats';   // LR-13: a panel's Back is its Circle
      this.press(d.b as Button);
      return false;
    }
    else if (act === 'disc') { this.chooseDisc(); return false; }
    else if (act === 'srcbtn') {
      if (S.screen !== 'home' || S.overlay) return false;
      // LR-23: on the launcher page the cog sits beside the legend's disc chip (the focus stays where it is). LR-39
      // (LR.R32): the overlay's list has no Disc item any more, and over a game the Disc step has no source.
      if (!deployChecks(S, A)[0]?.source) return false;
      this.toggleSource();
    }
    else if (act === 'discmark') {
      // LR-24 (LR.R23 (b)): the page's Home's disc mark is the disc's one control -- the source's menu where there is a
      // source to switch (the cog's act, CX-16), else the chooser (the chip's act). LR-39 (LR.R32): the overlay's Home
      // draws it too; over a game the Disc step has no source and its chooser is locked, so the press says the lock's line.
      // LR-46: Settings draws the marks too; its disc mark is the chooser, as the chip it replaced was (no source menu there).
      if (S.screen === 'options' && !S.overlay) { this.chooseDisc(); return false; }
      if (S.screen !== 'home' || S.overlay) return false;
      if (deployChecks(S, A)[0]?.source) this.toggleSource();
      else { this.chooseDisc(); return false; }
    }
    else if (act === 'markpad' || act === 'markmic') {
      // LR-25 (LR.R23 (e)): Home only -- since LR-39 (LR.R32) the overlay's Home too, which draws the page's marks; since
      // LR-46 Settings too, which draws them (the controller's mark its Controller tab, the microphone's its voice row).
      if ((S.screen !== 'home' && S.screen !== 'options') || S.overlay) return false;
      S.src.open = false;
      if (act === 'markpad') this.openSettings('controller');
      else this.openSettings('voice', ['mic-on', 'voice']);   // LUI-5: Voice & chat (was Communication)
    }
    else if (act === 'srcopt') { if (i === SEND_MENU_ROW && sendInMenu(S, A)) { S.src.row = i; this.openSendArea(true); } else this.pickSource(i); }   // DSH-11: SEND DISC
    else if (act === 'start') { this.start(); return false; }
    else if (act === 'persona') this.selectSignInProfile(i);
    else if (act === 'agree') { if (S.ag.view === 'privacy') return false; S.ag.row = i; this.press('cross'); return false; }   // R681 review (1): inert over the privacy notice
    else if (act === 'ag-privacy') { this.togglePrivacy(); this.render(); return false; }   // R681: the privacy line's button
    else if (act === 'ag-cancel') { this.noticeAction(true); this.render(); return false; }
    else if (act === 'remember') { if (S.overlay === 'signin' && !S.si.busy && this.remembers()) { S.si.remember = !S.si.remember; this.A.session.rememberChosen?.(S.si.remember); this.toggled(); } }   // OT.R61
    else if (act === 'key') { if (S.si.busy) return false; S.si.zone = 'keys'; S.si.kr = Number(d.r); S.si.kc = Number(d.c); this.siKey(S.si.kr, S.si.kc); if (S.si.busy) return false; }
    else if (act === 'stateflip') { S.states.row = i; this.flipState(i); return false; }
    else if (act === 'confirm') { S.confirmRow = i; this.press('cross'); return false; }
    this.render();
    return false;
  }

  /** In pointer mode, hover moves focus to the item, room or option row under the pointer. */
  hover(act: string, i: number): void {
    const S = this.S;
    if (S.input !== 'pointer') return;
    // CX-51 (the review's F1): silent, as the owner asked for clicks; the focus it left is kept for the click (`pointer`).
    const before = this.focusKey(false);
    this.hoverNow(act, i);
    const after = this.focusKey(false);
    if (after === before) return;
    if (this.hoverFrom === null) this.hoverFrom = before;
    this.hoverTo = after;
  }

  /**
   * The launcher's mouse on every list (a browser adaptation): a click whose release found another row than its press
   * (`./input`) focuses the pressed row and does no verb. That focus move is a click's, so it plays the move cue a click's
   * move plays (CX-51, `pointer`: a silent hover's move carried, or the focus moved here), once; no act, no act's cue.
   */
  pressedRowFocus(act: string, i: number): void {
    const S = this.S;
    S.opt.flip = undefined;                                           // as `pointer`: a flip's mark lasts one draw
    const before = this.focusKey(false);
    const hovered = this.hoverFrom !== null && this.hoverFrom !== before && this.hoverTo === before;
    this.hoverFrom = null;
    this.hoverNow(act, i);
    if ((hovered || this.focusKey(false) !== before) && !S.overlay) { this.A.cue?.selection(); this.cued = true; }
  }

  private hoverNow(act: string, i: number): void {
    const S = this.S;
    if (S.accountOpen) return;
    if (act === 'item' && S.item[S.cat] !== i) { S.item[S.cat] = i; this.render(); }
    else if ((act === 'discord' || act === 'github') && S.screen === 'home' && !S.overlay && S.item[S.cat] !== i) { S.item[S.cat] = i; S.src.open = false; this.render(); }
    else if (act === 'room' && S.rooms.row !== i) { S.rooms.row = i; this.render(); }
    else if (act === 'optrow' && (S.opt.row !== i || S.opt.zone !== 'rows')) { S.opt.row = i; S.opt.zone = 'rows'; this.render(); }
    else if ((act === 'remaprow' || act === 'remapslot') && S.screen === 'remap' && S.rm.row !== i && !this.remapListening()) { S.rm.row = i; this.render(); }
    else if (act === 'pssrow' && S.screen === 'pressureSetup' && S.ps.row !== i) { S.ps.row = i; this.render(); }   // DS3-SXS
    else if (act === 'loside' && S.screen === 'loadoutSides' && S.lo.row !== i) { S.lo.row = i; this.render(); }
    else if (act === 'lorow' && S.screen === 'loadouts' && S.lo.row !== i) { S.lo.row = i; this.render(); }
    else if (act === 'loedit' && S.screen === 'loadout' && S.lo.edit !== i) { S.lo.edit = i; this.render(); }
    else if (act === 'pfrow' && S.screen === 'persona' && S.pf.row !== i) { S.pf.row = i; this.render(); }       // CX-PERSONA
    else if (act === 'pfedit' && S.screen === 'personaEdit' && S.pf.edit !== i) { S.pf.edit = i; this.render(); }
    else if (act === 'pfnew' && S.screen === 'personaNew' && S.pf.nw.row !== i) { S.pf.nw.row = i; this.render(); }
    else if (act === 'pfrec' && S.screen === 'record' && S.pf.rec !== i) { S.pf.rec = i; this.render(); }
    else if (act === 'lbrow' && S.screen === 'room' && S.lb.row !== i) { S.lb.row = i; this.render(); }           // CX-LOBBIES
    else if (act === 'lbgame' && S.screen === 'game' && S.lb.grow !== i) { S.lb.grow = i; this.render(); }
    else if (act === 'lbcustom' && S.screen === 'custom' && S.lb.crow !== i) { S.lb.crow = i; this.render(); }
    else if (act === 'svrow' && S.screen === 'server' && S.sv.row !== i) { S.sv.row = i; this.render(); }
    else if (act === 'mdrow' && S.screen === 'mods' && S.md.row !== i) { S.md.row = i; this.render(); }   // B206 ML-2
    else if (act === 'replay' && S.screen === 'replays' && S.rp.row !== i) { S.rp.row = i; this.render(); }   // the mouse on every list: focus only
  }

  /** The current home item (for the legend). */
  homeItem() { return homeItems(CATS[this.S.cat]!.id, this.S, this.A)[this.S.item[this.S.cat] ?? 0]; }

  /** The selected room while signed in, or null. */
  target() { return selectedRoom(this.S, this.A); }
}
