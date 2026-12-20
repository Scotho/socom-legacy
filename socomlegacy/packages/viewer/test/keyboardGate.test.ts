// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import { KEYBOARD_SITES } from '../src/keyboardTesting';
import { MenuPageInput } from '../src/menuInput';
import { SoftKeyboardKeys } from '../src/softKeyboardKeys';
import { TauntEditor } from '../src/tauntEditor';
import { FlyCamera } from '../src/camera';
import { WalkMode } from '../src/walk';
import { ScoreboardKeys } from '../src/scoreboardKeys';
import { FEATURE_BINDS_KEY, featureBindsRecord, parseFeatureBinds } from '../src/padExtras';
import { Fire } from '../src/fire';
import { TraversalPage } from '../src/traversalPage';
import { TacMap } from '../src/tacMap';
import { attachRoundTextKeys, RoundTextLine } from '../src/roundTextLine';
import { bootConsole } from '../src/console/app';
import { sampleAdapters } from '../src/console/sampleAdapters';
import { HOME_CATEGORY } from '../src/console/state';
import { mountShell } from './console/shell';

/**
 * OT.R29 and its clarification (the owner, 2026-10-04, asked "Should the keyboard be removed from release and demo
 * builds everywhere?", chose "Everywhere"): every keyboard input of the game -- the setup page, the front end's menus
 * and soft keyboard, the match's controls and hotkeys -- is attached only under a literal `import.meta.env.DEV`, which
 * every `vite build` folds to false and drops (`test/build_keyboard.test.ts` greps the build for each site's marker).
 * What stays is not game input: the page's own accessibility keys (Escape closing a tooltip, a popover or a binding
 * capture; the Controls tabs' arrows), the audio unlock's gesture, a key clearing the pad's focus ring, and the
 * playtest room's instruments (its Mark key and its input heartbeat). Since OT.R62 (the owner, 2026-10-17) one player's
 * key besides: Escape closing the console's open popup, in every build (`console/input.ts`, MODAL-CLOSE). The launcher's
 * START is Craig's amendment of OT.R29 (2026-10-20: the launcher is excluded): Enter, Space, o and p, which also mark the
 * keyboard, on every build including a release (`console/input.ts`). The keymap, and
 * in-game controls, stay under the gate.
 */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
// `voice/` since SVC-22b (web sprint 20): the talk keys (`voice/headset.ts`, the `s2u-kb-voice` site) live there.
// `forge/` since FG.R9 (OT.R52): the forge's shortcuts (`forge/page.ts`, the `s2u-kb-forge` site).
// `modern/` since LATER 86 (the console batch 2, 2026-10-17): the modern tree -- the overlay, the dialogs, the replay
// viewer the console's Watch mounts -- read with its subfolders (it has them; the three above are flat).
const tree = (d: string): string[] => readdirSync(resolve(SRC, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(`${d}/${e.name}`) : [`${d}/${e.name}`]));
// `console/` since CX-28 (2026-10-18), with its subfolders: MODAL-CLOSE read `console/input.ts` alone, so the adapters'
// key listeners (`adapters/replays.ts`' release stoppers, `adapters/index.ts`' keyboard-seen mark) went unread.
// `forge/shell/` since the FC2 batch review's B-5 (2026-11-13): the dock shell's sash keys (`forge/shell/dockShell.ts`,
// 434a494cbc), its workspace's and the card stack's keys went unread while `forge/` was read flat. `forge/` with every
// subfolder since PR #5's review (crispy's import, OT.R112): `forge/geometry/` and `forge/panels/` held thirteen key
// listeners the folder list never read; walked, a folder added later is read without an edit here.
const files = [...readdirSync(SRC), ...['net', 'voice'].flatMap((d) => readdirSync(resolve(SRC, d)).map((f) => `${d}/${f}`)), ...tree('modern'), ...tree('console'), ...tree('forge')].filter((f) => f.endsWith('.ts'));
/**
 * A line that attaches a key listener: `addEventListener('keydown' | 'keyup', ...)`; since CX-28 a helper's
 * `name(target, 'keydown' | 'keyup', ...)` too -- the console's `on()` (`console/input.ts`) attaches its keymap and its
 * field keys that way, which the first form never saw; and the audio unlock's gesture list.
 */
const keyListener = (line: string): boolean =>
  /addEventListener\??\.?\(\s*'key(down|up)'/.test(line) || /\b[A-Za-z_$][\w$]*\(\s*[\w$.]+\s*,\s*'key(down|up)'/.test(line) || /'keydown', 'touchend'/.test(line);
/** The keyboard listeners that are not game input, by file and a fragment of their line. */
const NOT_GAME_INPUT: readonly [string, string][] = [
  ['audio.ts', "'keydown', 'touchend'"],                         // the audio unlock: any gesture
  // FUI-23 (browser adaptation): the Forge rules cues' audio-unlock gesture list, the same events `audio.ts` listens to; it
  // asks a held cue's output to run and reads no key as input (OT.R29's exemption, as `audio.ts` has).
  ['forge/rulesCues.ts', "'keydown', 'touchend'"],
  // The Forge's own accessibility keys (browser adaptations): Enter or Space on the axis widget's end, Escape closing the
  // asset view's, Play's and Select's popovers, Escape cancelling a scrub's drag.
  ['forge/page.ts', "end.addEventListener('keydown', (event) => {"],
  // (FC2: the old docks' resize handle and its arrow keys left with the docks; the dock shell's sash takes them now, an
  // editor key of OT.R68's group below, `forge/shell/dockShell.ts`)
  ['forge/page.ts', "doc.addEventListener('keydown', event => {"],
  ['forge/page.ts', "doc.addEventListener('keydown', (e) => {"],
  ['forge/page.ts', "field.addEventListener('keydown', (e) => {"],   // the outliner's folder rename: Enter keeps, Escape cancels (a text field's own keys)
  // PR #5 (crispy's rewrite, OT.R112; as `forge/releaseGate.test.ts` lists them, 81e22ef980): the scrub's Escape listens on
  // the field's own document (`keys`), was `doc`, the same Escape-only cancel; the asset picker's and the asset preview
  // card's Escape (each `onKey` an Escape-only close, FP-1b below); AI Navigation mode's soil menu's Escape (`away`: a key
  // other than Escape does nothing).
  ['forge/scrub.ts', "keys.addEventListener('keydown', onKey, true);"],
  ['forge/page.ts', "doc.addEventListener('keydown', onKey, true);"],
  ['forge/aiPaint.ts', "doc.addEventListener('keydown', away, true);"],
  // PR #6 (crispy's import, OT.R112; OT.R68, the Forge's creation UI): the legend bar's device switch -- a key press marks
  // the keyboard and mouse as the device in use (`usingKeysMouse`: no key read as input, a class and a redraw); and the
  // editor's Simulate Lobby's ARMORY keys (`forge/playLobby.ts` `onKey`, the page-only lobby before Play: no match runs;
  // `forge/releaseGate.test.ts` OT_R68 lists it too).
  ['forge/page.ts', "globalThis.addEventListener?.('keydown', usingKeysMouse, true);"],
  ['forge/playLobby.ts', "o.doc.addEventListener('keydown', onKey, true);"],
  // The Forge shell's own (FC2 B-5; browser adaptations): Escape closing an open workspace (the dock shell's and the old
  // panel host's, each on the workspace's own root), and the card stack's Escape (its Back) and its Tab focus trap.
  ['forge/shell/dockShell.ts', "workspace?.root.addEventListener('keydown', onWorkspaceKey);"],
  ['forge/shell/panel.ts', "workspace?.root.addEventListener('keydown', onWorkspaceKey);"],
  ['forge/shell/cards.ts', "host.addEventListener('keydown', onKey);"],     // Escape: the top card's Back
  ['forge/shell/cards.ts', "doc.addEventListener('keydown', onTab);"],      // Tab: the top card's focus trap
  // PR #5's review (the scan walks `forge/` whole now; crispy's import, OT.R112; as `forge/releaseGate.test.ts` lists them).
  // On the document, each bound only while its own popup is open and Escape-only (the PR #5 review case below holds each
  // handler's form): Geometry mode's climb menu (`away`), its block-shape menu (`key`), the script graph's step menu (`key`).
  ['forge/geometry/editor.ts', "doc.addEventListener('keydown', away, true);"],
  ['forge/geometry/editor.ts', "doc.addEventListener('keydown', key, true);"],
  ['forge/panels/stepMenu.ts', "doc.addEventListener('keydown', key, true);"],
  // On a field or a control of its own, each a whole line, so a handler taking another key no longer matches: the
  // Inspector's suggestion field and a held-open Data dropdown (Escape, Enter or Tab closes its list), an Inspector field's
  // Enter (commits, by blur); the script graph's sequence rename (Enter keeps, Escape cancels) and a node head's Enter or
  // Space (a button's activation: choose the node); the texture inspector's two number fields' Enter (commits, by blur).
  ['forge/panels/inspectorPanel.ts', "input.addEventListener('keydown', (k) => { if (k.key === 'Escape' || k.key === 'Enter' || k.key === 'Tab') suggestOpen?.close(); });"],
  ['forge/panels/inspectorPanel.ts', "s.addEventListener('keydown', (k) => { if (k.key === 'Escape' || k.key === 'Enter' || k.key === 'Tab') close(); });"],
  ['forge/panels/inspectorPanel.ts', "if (input instanceof HTMLInputElement && e.kind !== 'check') input.addEventListener('keydown', (k) => { if (k.key === 'Enter') input.blur(); });"],
  ['forge/panels/scriptGraph.ts', "input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });"],
  ['forge/panels/scriptGraph.ts', "head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });"],
  ['forge/panels/textureInspector.ts', "i.addEventListener('keydown', (k) => { if (k.key === 'Enter') i.blur(); });"],
  ['forge/panels/textureInspector.ts', "distance.addEventListener('keydown', (k) => { if (k.key === 'Enter') distance.blur(); });"],
  ['startupNavigation.ts', 'this.clearFocus()'],                 // a key clears the pad's focus ring
  ['ui.ts', "pop.querySelector('#controls-tabs')?.addEventListener('keydown'"], // the tabs' arrows (twice)
  ['ui.ts', "button.addEventListener('keydown'"],                  // a tab's arrow keys
  ['ui.ts', 'Escape closes the popover'],                          // the Controls popover's Escape
  // The playtest room's instruments (research 241 §1; ?devmode&playtest= only): the Mark key and the input heartbeat
  // to the session service's inactivity clock. Neither reaches the game.
  ['playtestSession.ts', "doc.addEventListener('keydown', onKey)"],   // F8 marks the moment
  ['playtestSession.ts', "doc.addEventListener('keydown', onInput)"], // a key is human input: the heartbeat
  // XBOX-DIAG's input sources (an instrument, every build): a key press counted, passive, its key never read; no game input.
  ['inputSources.ts', "win.addEventListener('keydown', key, opts);"],
  // The test room's bar map dropdown (TR-1, the test room's maps plan TR.R2): a native <select> whose own keys move it;
  // these mark the key's task so a closed select's key-driven change is undone (no reload), and read no key as input.
  ['testroomMapBar.ts', "this.select.addEventListener('keydown'"],  // marks a key that moves the closed select
  ['testroomMapBar.ts', "this.select.addEventListener('keyup'"],    // clears that mark
  // Forge's native Settings range (FDL-1, browser adaptation): releasing a range key activates its selected endpoint
  // when Original's thumb already sits there and the browser emits no change. Writes layout Settings only, no game input.
  ['forge/page.ts', "lightIn.addEventListener('keyup'"],
  // KEYBOARD-WHISPER (OT.R48, the owner 2026-10-12: "keyboard in round is acceptable"; research 266 §3.9): the online
  // round's USB-keyboard text line, the original's own text entry (`FUN_002c6c70`) -- a player's, in every build, as the
  // soft keyboard's text entry is; never a game control (`ROUND_TEXT_KEYS_READING`) and no `keyboardSite`.
  ['roundTextLine.ts', "target.addEventListener('keydown', down, true)"],
  // STREAMER-P1 (OT.R152, a labelled browser adaptation; the controller's ruling, 2026-11-24): Streamer mode's Ctrl+Shift+S
  // toggle, in every build, as the feature ships in a release. Not game input: it reads that chord only and never prevents or
  // stops any other key, so the game's keys (Ctrl's crouch among them) fire as before (`test/streamerMode.test.ts` pins it).
  // BIND-COLUMN (OT.R169): the same listener reads the page features' binds (Ctrl+Shift+S Streamer mode's default), each a
  // page feature's toggle, never a game key; it prevents only the key of a bind it acts on.
  ['streamerMode.ts', "target.addEventListener('keydown', e0.onKey, true);"],
  // BIND-COLUMN's review fold B1 (OT.R169): the page features' other keys on the bubble phase, behind the round's /w line
  // and the soft keyboard (each stops a key it types on the window's capture), never in a text field; no game key.
  ['streamerMode.ts', "target.addEventListener('keydown', e0.onFeature);"],
  // LATER 86: the modern tree's focus and accessibility keys, one by one (file :line at 2026-10-17, then the reason). A
  // browser adaptation's own controls; none reaches the game.
  ['modern/overlay/index.ts', "root.addEventListener('keydown', onKey)"],        // :329 the overlay's Tab trap (`trapTab`)
  ['modern/report/index.ts', "root.addEventListener('keydown', onKey)"],         // :244 the Report dialog's Tab trap and Escape (close)
  // The touch layout editor (chris/mobile-layout-settings, the plan 2026-10-17-mobile-layout-settings.md; a browser
  // adaptation): its own dialog's arrow keys, which move a touch button's marker; none reaches the game. (Its Escape is
  // OT.R62's, below.)
  ['mobileLayoutEditor.ts', "el.addEventListener('keydown', (e) => {"],         // :112 the arrow keys nudge the focused touch button's marker
  // CX-28 (2026-10-18): the console's key listeners of every build that are not a game control (file :line, then the
  // reason). The real fields -- the sign-in's, Search's and the Profile's -- type natively in every build (CX.R6), as the
  // soft keyboard's text entry does; and the replay viewer's layer, in a release build, takes keys away, reading none.
  ['console/input.ts', "on(doc, 'keydown', onFieldKey, true)"],            // :174 a printable key moves the focus into the open dialog's field
  ['console/input.ts', "on(doc, 'keydown', onFieldEnter)"],                // :194 Enter in the sign-in's fields sends it (CX-24)
  // LR-30 (LR.R24, the owner 2026-10-27: "wasd ... arrow keys for menu nav", "yes keyboard menu nav can reach release builds"):
  // the launcher's menu keys, every build -- the console's menus only (the overlay over a game reads none), never a game key.
  ['console/input.ts', "on(win, 'keydown', onMenuKey)"],
  ['console/input.ts', "on(doc, 'keydown', onAccountKeys, true)"],          // browser account disclosure: native activation/accessibility; underlying keys stand down
  ['console/donations.ts', "win.addEventListener('keydown', key, true)"],      // PR #824 :142 the donation meter's own keys: native activation (Enter, Space) on the meter, and its open dialog's Tab trap and Escape -- the launcher's, never a game key
  // RVK-B (LATER 966): the viewer takes its keys in every build now (`RVK_REPLAY_VIEWER` below); these three stay as they read.
  ['console/adapters/replays.ts', "layer.addEventListener('keydown', stopAll, true)"], // :257 a caller's `keyboard: false`: every key stops at the layer
  ['console/adapters/replays.ts', "layer.addEventListener('keyup', stopAll, true)"],   // :258 the same at keyup (a button's Space clicks there)
  ['console/adapters/replays.ts', "layer.addEventListener('keydown', stopTaken)"],     // :259 a key the viewer took goes no further (the console's menu keys)
  // CX-25 retired `modern/index.ts`'s sign-in panel Escape and `modern/settings/index.ts`'s three (the slider's keys, a
  // category's Escape, the list's roving focus) with the modern shell; CX-26 retired `modern/dialog.ts`'s Tab trap,
  // `modern/logoff.ts`'s and `modern/agreement/agreement.ts`'s two arrow keys, `modern/osk.ts`'s last-input mark and
  // `startupSettingsView.ts`'s binding-listen Escape with their modules' remainder; the case below holds that no entry
  // outlives its line.
];

/**
 * MODAL-CLOSE (the console launcher plan, 2026-10-17): OT.R62's group -- a key a player reads in a release build, not an
 * accessibility key nor an instrument: Escape closing a popup. MISSION OT.R62 (the owner: "esc in release builds: fine
 * to add for players") narrows OT.R29 for this one key and this one act; every other key stays under OT.R29.
 */
const OT_R62_ESCAPE: readonly [string, string][] = [
  ['console/input.ts', "doc.addEventListener('keydown', onEscape, true)"],      // :151 OT.R62: Escape closes a popup in every build
  ['mobileLayoutEditor.ts', "d.addEventListener('keydown', (e) => { if (e.key === 'Escape')"], // :143 OT.R62: Escape closes the touch layout editor, as Cancel
  ['operatorToast.ts', "win?.addEventListener('keydown', onKey, true)"],     // OA-3 OT.R62: Escape closes the operator's say toast, ahead of the menu under it
];

/**
 * The launcher's START on every build (OT.R29 amended 2026-10-20 by Craig: the launcher is excluded). The keymap stays
 * folded away; these two listeners are the page's own START, not a game control. `console/input.ts` presses START
 * (Enter, Space, o, p) when the keymap is not attached, and marks the keyboard with it: no other key marks it (the
 * merge controller's call on #400's invite question, 2026-10-20).
 */
const LAUNCHER_START: readonly [string, string][] = [
  ['console/input.ts', "on(win, 'keydown', onLauncherStart)"],
];

/**
 * OT.R169 (the owner, 2026-11-29, seat redotcom-53: "Allow keyboard binds to all buttons now as well", narrowed by his "I was
 * hoping to let people be able to bind things like scoreboard to tab or change weapon fire rate to a keybind if they wanted
 * as convenience, not fully allow this"): the bound-key reader (`controllerInput.ts` `BoundKeyReader`) in every build --
 * the keys a player bound on Button mapping, read only while a controller is read (a keyboard alone never plays a match),
 * never a stick or a mouse button, never in a text field; and a slot's key listen there. No default keymap ships: the
 * development keymap (`KEYBOARD_SITES`) stays under the literal gate. It narrows OT.R29 for binds only.
 */
const OT_R169_BOUND_KEYS: readonly [string, string][] = [
  ['controllerInput.ts', "doc.addEventListener('keydown', this.onDown, true);"],   // OT.R169: a bound key held, or a slot's listen
  ['controllerInput.ts', "doc.addEventListener('keyup', this.onUp, true);"],       // OT.R169: its release
];

/**
 * LATER 2020 (MISSION OT.R192; browser adaptations, OT.R28 / OT.R169; the owner, 2026-12-04: "show scoreboard (defaults to
 * tab)"): the scoreboard's hold on its page bind (`./padExtras` `scoreboard`, Tab by default), in every build and with no
 * controller -- it shows the board, a HUD view only, and feeds no input lane; its development keyboard site stays under
 * the literal gate.
 */
const OT_R192_PAGE_BINDS: readonly [string, string][] = [
  ['scoreboardKeys.ts', "target.addEventListener('keydown', this.onDown as EventListener);"],
  ['scoreboardKeys.ts', "target.addEventListener('keyup', this.onUp as EventListener);"],
];

/**
 * OT.R68 (the owner, 2026-10-21: keyboard and mouse for everything in the forge's creation UI, not once its matches have
 * started): the forge editor's keys in every build -- its map (`forge/page.ts`, `forge/keys.ts`), its camera's and its
 * Walk's, which attach under `DEV || forgeKbm` (only `forge/page.ts` passes `forgeKbm`, `test/forgeKbm.test.ts`). Every
 * other camera and walk -- /testroom's, the match's -- keeps the literal gate. Their markers stay under it.
 */
const OT_R68_FORGE: readonly [string, string][] = [
  ['forge/page.ts', "globalThis.addEventListener('keydown', (e) => {"],          // the editor's map, every build
  ['forge/page.ts', "globalThis.addEventListener('keydown', onLeaseKey);"],       // R3-A: the focus lease's exit, every build
  // FC2-6 (434a494cbc; the FC2 batch review's B-5): the dock shell's sash -- the arrows along its split resize the two panes
  // beside it (Shift a larger step), as the old docks' resize handle did; the editor's own, every build.
  ['forge/shell/dockShell.ts', "el.addEventListener('keydown', (e) => {"],
  // PR #5 (crispy's rewrite, OT.R112; the same entries as `forge/releaseGate.test.ts`'s OT_R68, 81e22ef980): each an
  // editor key, none a game key -- the Outliner's rename key (`outliner.rename`, typing refused first); Ctrl / Cmd held
  // flipping the snaps for a drag; AI Navigation mode's Shift (the sampler's cursor) and its Escape (Select, then
  // deselect, only while the mode is active); the shortcut editor's chord capture (Edit > Preferences), which reads every
  // key while it records one.
  ['forge/page.ts', "outliner.addEventListener('keydown', (e) => {"],
  ['forge/page.ts', "doc.addEventListener('keydown', (e) => { if (e.key === 'Control' || e.key === 'Meta') setCtrlSnapFlip(true); }, true);"],
  ['forge/page.ts', "doc.addEventListener('keyup', (e) => { if (e.key === 'Control' || e.key === 'Meta') setCtrlSnapFlip(false); }, true);"],
  ['forge/aiPaint.ts', "doc.addEventListener('keydown', (e) => {"],
  ['forge/aiPaint.ts', "doc.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.setShift(false); }, true);"],
  ['forge/shortcutEditor.ts', "win.addEventListener('keydown', onKey, true);"],
  ['forge/shortcutEditor.ts', "win.addEventListener('keyup', onKeyUp, true);"],
  // PR #5's review (the scan walks `forge/` whole now): Geometry mode's shortcuts (`forge/geometry/editor.ts` `onKey`),
  // an editor key; `onKey` opens on `!this.active || this.deps.matchHeld()` (fbe25ad323), held by the case below as
  // `forge/releaseGate.test.ts` holds it, so a Play match reads none of them.
  ['forge/geometry/editor.ts', "doc.addEventListener('keydown', (e) => this.onKey(e), true);"],
  // R4 (dot's FCW-S1-ASSETS, b293f72f7) named the asset preview's keys here; FUI-22 (D1) made the preview a tooltip,
  // which takes no keys, so the line went and its entry with it (the page's Escape hides the tooltip, `forge/keys.ts`).
  ['camera.ts', "globalThis.addEventListener('keydown', this.onKeyDown)"],        // under `DEV || this.forgeKbm`
  ['camera.ts', "globalThis.addEventListener('keyup', this.onKeyUp)"],
  ['walk.ts', "target.addEventListener('keydown', this.onKey as EventListener)"], // under `DEV || this.camera.forgeKbm`
  ['walk.ts', "target.addEventListener('keyup', this.onKeyUp as EventListener)"],
];

/**
 * RB-8 (the replay batch, KBM-2; OT.R114, RB.R4): the test room's own key listeners of every build -- `main.ts`'s, each
 * wrapped in `testroomKeys` (the literal fold or the page's `kbmAllowed`, asked at each event; a release always runs), and
 * the traversal's release, which `bindKeys` attaches only under the literal gate or a page's opt-in (its keydown asks the
 * opt-in again). The case below holds each to its form.
 */
const OT_R114_TESTROOM: readonly [string, string][] = [
  ['main.ts', 'testroomKeys('],
  ['traversalPage.ts', "target.addEventListener('keyup', ((e: KeyboardEvent) => {"],
  // PR #5 (crispy's import; OT.R114 (1), "keyboard and mouse is ALLOWED for the test room and the forge", not an online
  // match): the Forge's Play match's copy of the test room's keys (X, I, 1-5, B), `matchMount.ts` `bindTestroomKeys`, each
  // on `kbmWin`, whose keydown asks `kbmNow` (a `kbm` page -- only `forge/match.ts` passes one -- while its client is the
  // loopback, `kbmAllowed`) at each press; bound only `if (o.kbm !== undefined)`. The case below holds that form.
  ['matchMount.ts', "target.addEventListener('keydown', ((e: KeyboardEvent) => {"],
  ['matchMount.ts', "target.addEventListener('keyup', ((e: KeyboardEvent) => {"],
];

// LATER 86's two findings (the replay transport's playback keys, `replays/transport.ts`, and the viewer's Escape for Back,
// `replays/view.ts`) were gated only by their caller's `keys` option; the seat's call (the owner's rule, 2026-10-04:
// players use a controller only, the keyboard a local testing option compiled out of release) put a literal
// `import.meta.env.DEV` at both sites. RVK-B (LATER 966, V21.R7) lifted that fold for the replay viewer alone, on the
// owner's word of 2026-11-12 -- its listeners are `RVK_REPLAY_VIEWER`'s, below; a match keeps OT.R29.

/**
 * RVK-B (LATER 966, V21.R7; closes LATER 628 and the replay batch's Q6): the owner, 2026-11-12, "The replay mode should be
 * fully navigable with keyboard and mouse. Every view." The replay viewer's own key listeners, in every build where its
 * caller's `keys` says (both callers' default: true) -- the transport's (its keys and its jumps' held Enter / Space) and
 * the viewer's (the cameras, the spectator's presses, the held keys on the world's camera, the keys list, Escape for Back).
 * Each sits on the viewer's own element (its box, a jump button), never the window, the global or the document: the
 * viewer also opens in the in-game overlay over a game page, and no match page gains a key (OT.R29 stands for a match;
 * OT.R48 untouched). The framed world stays deaf: its gates are the cases below, untouched. The case after holds each
 * entry to one live line, outside the development fold, on an element of the viewer's.
 */
const RVK_REPLAY_VIEWER: readonly [string, string][] = [
  ['modern/replays/transport.ts', "host.addEventListener('keydown', onKey)"],         // the transport's keys, on the viewer's box
  ['modern/replays/transport.ts', "host.addEventListener('keyup', onKeyUp)"],         // J / L let go: the hold ends (RVK-A)
  ['modern/replays/transport.ts', "b.addEventListener('keydown', onButtonKey)"],      // << / >> held by Enter or Space (RVK-A)
  ['modern/replays/transport.ts', "b.addEventListener('keyup', onButtonKey)"],
  ['modern/replays/view.ts', "wrap.addEventListener('keydown', onViewerKey)"],         // the cameras, presses, held keys, ?, Escape
  ['modern/replays/view.ts', "wrap.addEventListener('keyup', onViewerKeyUp)"],         // a held key let go; a press at its release
];


/**
 * FP-1b (REVIEW-C 18): the Forge page's accessibility exemptions are fragments, and `doc.addEventListener('keydown', ...)`
 * would match any later listener of that form -- a game key slipped past the gate unseen. Each is pinned to its live lines
 * exactly: how many lines it matches, and for the document's two forms the Escape-only guard that opens each handler.
 */
const FORGE_PAGE_EXEMPT_LINES: Readonly<Record<string, number>> = {
  "end.addEventListener('keydown', (event) => {": 1,
  "doc.addEventListener('keydown', event => {": 1,
  // FC2-4: three -- the Play settings popup's and the Select settings popup's Escape (page.ts:11326, 11775), and his menu
  // bar's (page.ts:12202): Escape shuts an open File / Edit / Window menu, no other key, on one line.
  // PR #5 (as `forge/releaseGate.test.ts`, 81e22ef980): five -- those three and his workplane pick's and tile drag's
  // Escape, each an Escape-only guard. His Ctrl snap line opens with the same words but is OT.R68's (listed there, so
  // not counted here). PR #6 took the Select settings popup and its Escape out and added the asset browser's Objects menu's
  // (page.ts:1460, `ESCAPE_ONLY_HIDE_INLINE`; R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in
  // the forge"): on the Forge page's document, Escape hides the page's own menu): five still (page.ts:1460, 2889, 12707,
  // 13196, 17440). LATER 2197: the Objects menu's handler is the two-line form now (`ESCAPE_ONLY` on its next line), on
  // the page's abort signal, taken off at its teardown.
  "doc.addEventListener('keydown', (e) => {": 5,
  // PR #5: the asset picker's and the asset preview card's, each `onKey` an Escape-only close.
  "doc.addEventListener('keydown', onKey, true);": 2,
  // PR #6: the legend bar's device switch (`usingKeysMouse`), on one line -- no key read as input, not a document guard.
  "globalThis.addEventListener?.('keydown', usingKeysMouse, true);": 1,
  "field.addEventListener('keydown', (e) => {": 1,   // the outliner's folder rename: Enter keeps, Escape cancels (a text field's own keys)
};
const ESCAPE_ONLY = /^\s*if \((?:e|event)\.key !== 'Escape' \|\| \w+\.hidden\) return;$/;
/** PR #5: the guard with its state the other way round -- `!workplanePicking || e.key !== 'Escape'`, `e.key !== 'Escape' || !tileDrag?.started`. */
const ESCAPE_ONLY_STATE = /^\s*if \((?:!\w+ \|\| )?e\.key !== 'Escape'(?: \|\| ![\w?.]+)?\) return;$/;
/** PR #5: a named handler's whole body one Escape-guarded close (`const onKey = ...`, the line before its listener's). */
const ESCAPE_ONLY_ONKEY = /^\s*const onKey = \(e: KeyboardEvent\): void => \{ if \(e\.key === 'Escape'\) \{ [^{}]* \} \};$/;
/** PR #5: a line OT.R68's group claims is the editor's, not an accessibility exemption (his Ctrl snap line). */
const otR68Claims = (l: string): boolean => OT_R68_FORGE.some(([f, frag]) => f === 'forge/page.ts' && l.includes(frag));
/**
 * PR #5's review: an OPEN FINDING, not an exemption ruled (as `forge/releaseGate.test.ts`'s `OPEN_MATCH_UNGUARDED`) --
 * Geometry mode's Shift and Ctrl / Cmd held, on the document with no `active` or `matchHeld` guard: under a Play match
 * started in Geometry mode a press still runs `setShiftHeld` and `setCtrlHeld` (the paint UI and hover, a drag under way,
 * the Knife's point redrawn). Reported to the coordinator; each pinned to its whole line so the scan stays red on any
 * change until it is ruled or guarded.
 */
const OPEN_MATCH_UNGUARDED: readonly [string, string][] = [
  ['forge/geometry/editor.ts', "doc.addEventListener('keydown', (e) => { if (e.key === 'Shift') this.setShiftHeld(true); if (e.key === 'Control' || e.key === 'Meta') this.setCtrlHeld(true); }, true);"],
  ['forge/geometry/editor.ts', "doc.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.setShiftHeld(false); if (e.key === 'Control' || e.key === 'Meta') this.setCtrlHeld(false); }, true);"],
];
/**
 * R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): PR #6's editor keys of the
 * Forge, exempt from OT.R29 ONLY because each is sandboxed in the Forge -- a file under `forge/`, on an element the Forge
 * makes or on the Forge page's own document (its own route, `pageEntry.ts` `PAGE_LOADERS.forge`), its handler touching the
 * Forge's own state alone (no walker, no match input, no game action). Each entry is its whole live line (and, where the
 * handler opens on the next line, that line too): a changed handler, the same line in another folder, or a new unlisted
 * Forge listener stays red. The case below holds each to one line under `forge/`. Line numbers at 7b94f25bea.
 */
const R1003_FORGE_SANDBOXED: readonly (readonly [string, string, string?])[] = [
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): geometry/editor.ts:6363, on Create's shape button the editor makes (`blockToolUi`), Enter / Space open or close its own shape menu.
  ['forge/geometry/editor.ts', "btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (menu.hidden) open(); else close(); } });"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): page.ts:1723-1724, on a popped-out float's window (the dock shell opens it, `forge-window.html`), a key not typed in a field re-sent to the Forge page's own body, and nothing forwarded while a match or Walk runs (`forward`'s first line returns on `FORGE_MATCHING_CLASS` or 'is-playing'; `forge/releaseGate.test.ts`); removed by the disposer on the next line, which the dock shell runs when the float docks, a match draws the viewport alone (each match start refreshes the shell at once), or the shell is disposed (`shell/dockShell.ts` render's popped loop, dispose).
  ['forge/page.ts', "pd.addEventListener('keydown', forward);"],
  ['forge/page.ts', "pd.addEventListener('keyup', forward);"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): panels/uvEditor.ts:208, on the UV editor's own sash (`forgeEl`), the arrows resize its own column.
  ['forge/panels/uvEditor.ts', "sash.addEventListener('keydown', (e) => {", "if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): panels/uvEditor.ts:531, on the UV editor's own canvas (`fx-uv-canvas`, not the game's), Escape cancels its drag, F frames its view.
  ['forge/panels/uvEditor.ts', "canvas.addEventListener('keydown', (e) => {", "if (e.key === 'Escape' && drag) { e.preventDefault(); e.stopPropagation(); cancel(); return; }"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): scatterBrush.ts:260 and :264, on the Forge page's document (built once in `mountForge`, page.ts:4016), Shift recolours the brush's ring, Escape ends the brush only while `active()` (no match, page.ts:4018); nothing prevented; both on the brush's own signal, aborted at the page's teardown (`ScatterBrush.dispose`, LATER 2197).
  ['forge/scatterBrush.ts', "doc.addEventListener('keydown', (e) => {", "if (e.key === 'Shift') this.setShift(true);"],
  ['forge/scatterBrush.ts', "doc.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.setShift(false); }, { capture: true, signal: this.listening.signal });"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): toolMenu.ts:60, on the document only while its own tool list is open (removed at its close, :46), Escape-only (`key`) closing that list.
  ['forge/toolMenu.ts', "doc.addEventListener('keydown', key, true);"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): tooltip.ts:133, installed by `mountForge` (page.ts:964) on the Forge page's document, removed by its undo (:140); a key hides the Forge's tooltip, reads no key, prevents nothing.
  ['forge/tooltip.ts', "doc.addEventListener('keydown', hide, true);"],
  // R1003 (the owner, 2026-12-11: approved adding the Measure tool to the sandboxed list): measureTool.ts:473-474, the Measure tool's (made by the Forge page alone, `mountForge`): on the Forge's window, its key (`view.measure`) turns the tool on or off; while it is on, Esc, Enter, Backspace, Delete and X / Y / Z held (an axis lock, let go on key-up) act on the measurement under way; with a saved measurement selected, Delete / Backspace delete it and Esc lets it go; a field's keys never (`onKey`'s first lines).
  ['forge/measureTool.ts', "win.addEventListener('keydown', (e) => this.onKey(e as KeyboardEvent), true);"],
  ['forge/measureTool.ts', "win.addEventListener('keyup', (e) => this.onKeyUp(e as KeyboardEvent), true);"],
  // R1003 (the owner, 2026-12-12: approved adding the Path tool to the sandboxed list): pathTool.ts:180-181, the Path tool's (made by the Forge page alone, `mountForge`): on the Forge's window, while it is on or a point is dragged, Shift and X / Y / Z held (an axis lock, let go on key-up), Esc, Enter, Backspace and Delete act on the path under way or the one selected; a field's keys never (`onKey`'s first lines).
  ['forge/pathTool.ts', "win.addEventListener('keydown', (e) => this.onKey(e as KeyboardEvent), { capture: true, signal });"],
  ['forge/pathTool.ts', "win.addEventListener('keyup', (e) => this.onKeyUp(e as KeyboardEvent), { capture: true, signal });"],
  // R1003 (the owner, 2026-12-12: approved adding the Geometry layer's texture picker to the sandboxed list): geometry/editor.ts:1461, the Texture tab's picker button (made by the Forge page alone, `mountForge`): Enter or Space on the focused button opens the texture browser, as its click does.
  ['forge/geometry/editor.ts', "pick.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') browse(e); });"],
  // R1003 (the owner, 2026-12-12: approved adding the History panel's slider to the sandboxed list): panels/historyPanel.ts:88, the History panel's scrub slider (made by the Forge page alone, `mountForge`): Esc during a drag puts the slider back where the drag began; every other key is the slider's own.
  ['forge/panels/historyPanel.ts', "slider.addEventListener('keydown', (e) => {"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"; 2026-12-19, the tests mended): assetMode.ts, Asset Inspector's list rows (its own card): Enter or Space chooses a row, as its click does.
  ['forge/assetMode.ts', "r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { choose(); e.preventDefault(); } });"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"; 2026-12-19, the tests mended): contextMenu.ts, the Forge's right-click menu, only while it is open (removed at close): its keys (Escape, the arrows, Enter), heard before the page's own.
  ['forge/contextMenu.ts', "(win ?? doc).addEventListener('keydown', key as EventListener, true);"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"; 2026-12-19, the tests mended): page.ts, the Forge page's right press: a key during it marks it no plain right click (no menu then); nothing else read.
  ['forge/page.ts', "doc.addEventListener('keydown', () => { if (rightPress) rightPress.keyed = true; }, true);"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"; 2026-12-19, the tests mended): page.ts, the Forge page's list rows (Enter or Space shows the row, as its click does).
  ['forge/page.ts', "li.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); show(e); } });"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"; 2026-12-19, the tests mended): placeTool.ts, the Place tool's (made by the Forge page alone): Shift recolours its marker, as the scatter brush's; removed with the tool (its signal).
  ['forge/placeTool.ts', "doc.addEventListener('keydown', (e) => {", "if (e.key === 'Shift') this.setShift(true);"],
  // R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"; 2026-12-19, the tests mended): placeTool.ts, the Place tool's Shift released.
  ['forge/placeTool.ts', "doc.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.setShift(false); }, { capture: true, signal });"],
];
/** PR #5's review: a named popup handler's whole body one Escape-guarded close (`const key = ...`, before its listener). */
const ESCAPE_ONLY_KEY =/^\s*const key = \(e: KeyboardEvent\): void => \{ if \(e\.key === 'Escape'\) \{ [^{}]* \} \};$/;
/** PR #5's review: the climb menu's `away` -- its one statement a close on Escape (a key) or a press outside (a pointer). */
const ESCAPE_ONLY_AWAY = /const away = \(e: Event\): void => \{\n\s*if \(e instanceof KeyboardEvent \? e\.key === 'Escape' : [^\n?]*\) \{\n\s*this\.closeClimbMenu\(\);\n\s*if \(e instanceof KeyboardEvent\) e\.stopPropagation\(\);\n\s*\}\n\s*\};\n/;
/** FC2-4: the one-line form -- the handler's whole body one Escape-guarded shut of the menu bar's open menus. */
const ESCAPE_ONLY_INLINE = /=> \{ if \((?:e|event)\.key === 'Escape'\) for \(const m of menus\) if \(m\.d\.open\) shut\(m\); \}\);\s*$/;
/**
 * PR #6, R1003 (the owner, 2026-12-06: "bring them in as long as they are sandboxed in the forge"): page.ts:1460, on the Forge
 * page's document, the asset browser's Objects menu (`objectKindMenu`, the page's own element): Escape hides it while it is
 * shown, no other key, nothing prevented -- the one-line form, the hidden element's name the same on both sides.
 */
const ESCAPE_ONLY_HIDE_INLINE = /=> \{ if \(e\.key === 'Escape' && !(\w+)\.hidden\) \1\.hidden = true; \}\);\s*$/;

/** Every `.ts` / `.tsx` file under `src/`, every folder, recursively (path relative to `src/`). */
const everySource = (d = ''): string[] => readdirSync(resolve(SRC, d), { withFileTypes: true })
  .flatMap((e) => { const p = d ? `${d}/${e.name}` : e.name; return e.isDirectory() ? everySource(p) : /\.tsx?$/.test(e.name) ? [p] : []; });
/**
 * The RVK-B review's finding 8, its scan: each `mountTransport(` call in the [path, text] pairs (the definition's own line
 * aside), as `path: line`. The RVK-B fold's finding 1: what it reads is `TRANSPORT_SCAN`, not the gate's `files`.
 */
const transportCalls = (entries: readonly (readonly [string, string])[]): string[] =>
  entries.flatMap(([f, text]) => text.split('\n').filter((l) => /\bmountTransport\(/.test(l) && !/function mountTransport\(/.test(l)).map((l) => `${f}: ${l.trim()}`));
const TRANSPORT_SCAN: readonly string[] = everySource();
/** The one call allowed: the viewer's, handed its own `.cx-replay` box. */
const VIEWER_TRANSPORT_CALL = /^modern\/replays\/view\.ts: transport = mountTransport\(wrap, /;

describe('every game keyboard listener is a development build\'s only (OT.R29, "Everywhere")', () => {
  it('each addEventListener of a key event sits under import.meta.env.DEV, or is listed as not game input', () => {
    const bad: string[] = [];
    for (const f of files) {
      const lines = readFileSync(resolve(SRC, f), 'utf-8').split('\n');
      lines.forEach((line, i) => {
        if (!keyListener(line)) return;
        if ([...NOT_GAME_INPUT, ...OT_R62_ESCAPE, ...LAUNCHER_START, ...OT_R169_BOUND_KEYS, ...OT_R192_PAGE_BINDS, ...OT_R68_FORGE, ...OT_R114_TESTROOM, ...RVK_REPLAY_VIEWER, ...OPEN_MATCH_UNGUARDED].some(([file, frag]) => f === file && line.includes(frag))) return;
        if (R1003_FORGE_SANDBOXED.some(([file, frag]) => file.startsWith('forge/') && f === file && line.includes(frag))) return;
        if (lines.slice(Math.max(0, i - 14), i + 1).some((l) => l.includes('import.meta.env.DEV'))) return;
        bad.push(`${f}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(bad).toEqual([]);
  });
  it("FP-1b: each of the Forge page's accessibility exemptions matches exactly its own lines; the document's two open on an Escape-only guard", () => {
    const lines = readFileSync(resolve(SRC, 'forge/page.ts'), 'utf-8').split('\n');
    for (const [frag, count] of Object.entries(FORGE_PAGE_EXEMPT_LINES)) {
      expect(NOT_GAME_INPUT.some(([f, x]) => f === 'forge/page.ts' && x === frag), frag).toBe(true);
      const at = lines.flatMap((l, i) => (l.includes(frag) && !otR68Claims(l) ? [i] : []));
      expect(at, frag).toHaveLength(count);
      if (frag.startsWith('doc.')) {
        for (const i of at) {
          const onKeyAt = frag.includes('onKey') ? lines.slice(0, i).map((l) => l.includes('const onKey = ')).lastIndexOf(true) : -1;
          expect(ESCAPE_ONLY.test(lines[i + 1]!) || ESCAPE_ONLY_STATE.test(lines[i + 1]!) || ESCAPE_ONLY_INLINE.test(lines[i]!)
            || ESCAPE_ONLY_HIDE_INLINE.test(lines[i]!)
            || (onKeyAt >= 0 && ESCAPE_ONLY_ONKEY.test(lines[onKeyAt]!)), `forge/page.ts:${i + 1}`).toBe(true);
        }
      }
    }
    // Beside them only the native Settings range's keyup (FDL-1), pinned to its one line by `forge/releaseGate.test.ts`.
    expect(NOT_GAME_INPUT.filter(([f, x]) => f === 'forge/page.ts' && x !== "lightIn.addEventListener('keyup'").map(([, x]) => x).sort()).toEqual(Object.keys(FORGE_PAGE_EXEMPT_LINES).sort());
  });
  it("R1003: the Forge's sandboxed editor keys -- each entry under forge/, one live key listener line, its handler's next line as listed; elsewhere the same line stays red", () => {
    expect(R1003_FORGE_SANDBOXED).toHaveLength(21);
    for (const [file, frag, next] of R1003_FORGE_SANDBOXED) {
      expect(file.startsWith('forge/'), file).toBe(true);
      expect(files, file).toContain(file);
      const lines = readFileSync(resolve(SRC, file), 'utf-8').split(/\r?\n/);
      const at = lines.flatMap((l, i) => (l.includes(frag) && keyListener(l) ? [i] : []));
      expect(at, `${file}: ${frag}`).toHaveLength(1);
      if (next !== undefined) expect(lines[at[0]! + 1]!.trim(), `${file}:${at[0]! + 2}`).toBe(next);
      // In R1003's group alone, never also an accessibility key, an OT.R68 editor key or an open finding.
      for (const group of [NOT_GAME_INPUT, OT_R68_FORGE, OPEN_MATCH_UNGUARDED]) expect(group.some(([f, x]) => f === file && x === frag), `${file}: one group`).toBe(false);
    }
    // The category names the Forge's files alone: the same line in a file outside forge/ is not exempted by it.
    const exempt = (f: string, line: string): boolean => R1003_FORGE_SANDBOXED.some(([file, frag]) => file.startsWith('forge/') && f === file && line.includes(frag));
    expect(exempt('forge/tooltip.ts', "  doc.addEventListener('keydown', hide, true);")).toBe(true);
    expect(exempt('tooltip.ts', "  doc.addEventListener('keydown', hide, true);")).toBe(false);
    expect(exempt('forge/tooltip.ts', "  doc.addEventListener('keydown', onKey, true);")).toBe(false);
  });
  it('CX-28: a helper\'s key listener is a listener -- the console\'s on() form is caught, as addEventListener is', () => {
    for (const l of ["if (opts.keymap) on(win, 'keydown', onKey);", "  on(doc, 'keyup', (ev) => {", "layer.addEventListener('keydown', stopAll, true);", "win.addEventListener?.('keyup', f)"]) expect(keyListener(l), l).toBe(true);
    for (const l of ["on(doc, 'pointerdown', f);", "win.addEventListener('focus', onFocus);", "const k = 'keydown';", "emit('keydown')"]) expect(keyListener(l), l).toBe(false);
    for (const f of ['console/input.ts', 'console/adapters/replays.ts', 'console/adapters/index.ts']) expect(files).toContain(f);
  });
  it('LATER 86: the folder list takes src/modern/ with its subfolders, and every modern exemption names one live listener line', () => {
    expect(files).toContain('modern/dialog.ts');
    expect(files).toContain('modern/agreement/agreement.ts');
    expect(files).toContain('modern/overlay/index.ts');
    const modern = NOT_GAME_INPUT.filter(([file]) => file.startsWith('modern/') || file.startsWith('console/'));   // CX-28: the console's too
    expect(modern.length).toBeGreaterThan(0);
    for (const [file, frag] of modern) {
      expect(files, file).toContain(file);
      const hits = readFileSync(resolve(SRC, file), 'utf-8').split('\n').filter((l) => l.includes(frag) && keyListener(l));
      expect(hits.length, `${file}: ${frag}`).toBe(1);   // a removed or moved listener takes its entry with it
    }
  });
  it('OT.R169: the bound-key reader is exempted by name, every build, on its live lines; every other keyboard site stays gated', () => {
    expect(OT_R169_BOUND_KEYS.map(([file]) => file)).toEqual(['controllerInput.ts', 'controllerInput.ts']);
    const src = readFileSync(resolve(SRC, 'controllerInput.ts'), 'utf-8').split('\n');
    for (const [, frag] of OT_R169_BOUND_KEYS) {
      expect(NOT_GAME_INPUT.some(([f, g]) => f === 'controllerInput.ts' && g === frag), 'OT.R169\'s group, not the accessibility keys\'').toBe(false);
      const at = src.flatMap((l, i) => (l.includes(frag) ? [i] : []));
      expect(at, frag).toHaveLength(1);
      expect(src.slice(Math.max(0, at[0]! - 14), at[0]! + 1).some((l) => l.includes('import.meta.env.DEV')), 'every build\'s').toBe(false);
    }
    // The reader marks no development keyboard site: the dev keymap's sites stay under the gate, none named by it.
    expect(src.join('\n')).not.toMatch(/keyboardSite\(/);
    expect(KEYBOARD_SITES as readonly string[]).not.toContain('s2u-bound-keys');
  });
  it('LATER 2020: the scoreboard\'s bound hold is exempted by name, every build, on its live lines, and reads the page bind', () => {
    const src = readFileSync(resolve(SRC, 'scoreboardKeys.ts'), 'utf-8').split('\n');
    const dev = 'import.meta.en' + 'v.DEV';                          // split: the leak check's key-file name
    const gate = (l: string): boolean => l.includes(`if (${dev}`) && l.replace(/\/\/.*$/, '').trimEnd().endsWith('{');   // a block the gate opens
    for (const [, frag] of OT_R192_PAGE_BINDS) {
      const at = src.flatMap((l, i) => (l.includes(frag) ? [i] : []));
      expect(at, frag).toHaveLength(1);
      expect(src.slice(Math.max(0, at[0]! - 3), at[0]! + 1).some(gate), 'not under a gate').toBe(false);
    }
    expect(src.join('\n')).toMatch(/featureKeys\(storedFeatureBinds\(\), 'scoreboard'\)/);
    expect(src.join('\n')).not.toMatch(/e\.code !== 'Tab'/);
  });
  it('MODAL-CLOSE: OT.R62\'s group -- a player\'s Escape closing a popup in every build -- is the console\'s and the touch layout editor\'s, each on its live line', () => {
    expect(OT_R62_ESCAPE.map(([file, frag]) => `${file} ${frag}`)).toEqual([
      "console/input.ts doc.addEventListener('keydown', onEscape, true)",
      "mobileLayoutEditor.ts d.addEventListener('keydown', (e) => { if (e.key === 'Escape')",
      "operatorToast.ts win?.addEventListener('keydown', onKey, true)",
    ]);
    for (const [file, frag] of OT_R62_ESCAPE) {
      expect(NOT_GAME_INPUT.some(([f, g]) => f === file && g === frag), `${file}: in OT.R62's group, not the accessibility keys'`).toBe(false);
      const src = readFileSync(resolve(SRC, file), 'utf-8').split('\n');
      const at = src.flatMap((l, i) => (l.includes(frag) ? [i] : []));
      expect(at, file).toHaveLength(1);
      expect(src.slice(Math.max(0, at[0]! - 14), at[0]! + 1).some((l) => l.includes('import.meta.env.DEV')), `${file}: every build's`).toBe(false);
    }
    // The editor's handler reads Escape alone (its arrow nudge is its own listener, the accessibility group's).
    const editor = readFileSync(resolve(SRC, 'mobileLayoutEditor.ts'), 'utf-8').split('\n').find((l) => l.includes(OT_R62_ESCAPE[1]![1]))!;
    expect(editor).toMatch(/\{ if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); finish\(\); \} \}\);$/);
    expect(files).toContain('console/input.ts');
    const named = OT_R62_ESCAPE.filter(([file]) => file.startsWith('console/'));
    expect(named.map(([file, frag]) => `${file} ${frag}`)).toEqual(["console/input.ts doc.addEventListener('keydown', onEscape, true)"]);
    const lines = readFileSync(resolve(SRC, 'console/input.ts'), 'utf-8').split('\n');
    const at = lines.flatMap((l, i) => (l.includes(named[0]![1]) ? [i] : []));
    expect(at).toHaveLength(1);
    // Outside the keymap's gate (it is every build's), and its handler reads Escape alone, then only while a popup is open.
    expect(lines.slice(Math.max(0, at[0]! - 14), at[0]! + 1).some((l) => l.includes('import.meta.env.DEV'))).toBe(false);
    const handler = lines.slice(lines.findIndex((l) => l.includes('const onEscape = ')), at[0]!).join('\n');
    expect(handler).toMatch(/if \(e\.key !== 'Escape' \|\| e\.metaKey \|\| e\.ctrlKey \|\| e\.altKey \|\| e\.isComposing\) return;/);
    expect(handler).toMatch(/if \(!ctl\.popupOpen\(\)\) return;/);
    expect(handler).not.toMatch(/keyboardSite\(|KEYMAP/);
  });
  it('OT.R68: the forge editor\'s group names live lines; the camera\'s and the walk\'s sit under the gate or the forge\'s opt-in', () => {
    const devFold = 'import.meta.en' + 'v.DEV';                       // split: see the launcher's case below
    for (const [file, frag] of OT_R68_FORGE) {
      const lines = readFileSync(resolve(SRC, file), 'utf-8').split('\n');
      const at = lines.flatMap((l, i) => (l.includes(frag) && keyListener(l) ? [i] : []));
      expect(at, `${file}: ${frag}`).toHaveLength(1);
      if (file.startsWith('forge/')) continue;                      // the forge creation UI's own (page, R4 the asset preview)
      const before = lines.slice(Math.max(0, at[0]! - 2), at[0]!);
      expect(before.some((l) => l.includes(`${devFold} || this.forgeKbm`) || l.includes(`${devFold} || this.camera.forgeKbm`)), `${file}: ${frag}`).toBe(true);
    }
  });
  it("RB-8: the test room's group -- main.ts's wrapped listeners and the traversal's release, which bindKeys attaches only under the gate or the opt-in", () => {
    const dev = 'import.meta.en' + 'v.DEV';
    const trav = readFileSync(resolve(SRC, 'traversalPage.ts'), 'utf-8').split('\n');
    const at = trav.flatMap((l, i) => (l.includes(OT_R114_TESTROOM[1]![1]) && keyListener(l) ? [i] : []));
    expect(at).toHaveLength(1);
    const bind = trav.findIndex((l) => l.includes('bindKeys(target: EventTarget = globalThis, kbm'));
    expect(bind).toBeGreaterThan(0);
    expect(bind).toBeLessThan(at[0]!);
    expect(trav[bind + 1]).toContain(`if (!${dev} && kbm === null) return;`);
    const main = readFileSync(resolve(SRC, 'main.ts'), 'utf-8').split('\n');
    const wrapped = main.filter((l) => keyListener(l) && l.includes('testroomKeys('));
    expect(wrapped.length).toBeGreaterThanOrEqual(6);
    for (const l of wrapped) expect(l, l.trim()).toMatch(/addEventListener\??\.?\('key(down|up)', testroomKeys\(/);
    // PR #5: the Forge Play match's copy (`matchMount.ts`): every key listener there is inside `bindTestroomKeys`, on
    // `kbmWin`, whose keydown asks `kbmNow` (OT.R114's page, offline: `kbmAllowed`), and the binding is a `kbm` page's only.
    const mm = readFileSync(resolve(SRC, 'matchMount.ts'), 'utf-8').split('\n');
    // PR #5's review: the whole call, its second argument the match's own client (the loopback's URL), so an argument that
    // always allows turns this red; and the keydown gate inside `kbmWin`'s own `addEventListener`, not anywhere in the file.
    expect(mm.filter((l) => l.trim() === 'const kbmNow = (): boolean => attached && o.kbm !== undefined && kbmAllowed(o.kbm, (net?.client ?? o.client)?.url);')).toHaveLength(1);
    const win0 = mm.findIndex((l) => l === '  const kbmWin = {');
    expect(win0).toBeGreaterThan(0);
    const win1 = mm.findIndex((l, i) => i > win0 && l === '  };');
    expect(mm[win0 + 1]).toBe('    addEventListener: (type: string, fn: EventListenerOrEventListenerObject): void => {');
    expect(mm[win0 + 2]).toBe('      const call: EventListener = (e) => {');
    expect(mm[win0 + 3]).toBe("        if (type === 'keydown' && (!kbmNow() || (o.blocked?.() ?? false))) return;");
    expect(mm.slice(win0, win1).filter((l) => l.includes('win.addEventListener(type, call);'))).toHaveLength(1);
    expect(mm.filter((l) => l.includes("if (type === 'keydown' && (!kbmNow() || (o.blocked?.() ?? false))) return;"))).toHaveLength(1);
    const binder = mm.findIndex((l) => l.includes('const bindTestroomKeys = (): void => {'));
    expect(binder).toBeGreaterThan(0);
    expect(mm[binder + 1]).toContain('const target = kbmWin as unknown as EventTarget;');
    const binderEnd = mm.findIndex((l, i) => i > binder && l === '  };');
    const mmAt = mm.flatMap((l, i) => (keyListener(l) && /addEventListener\(/.test(l) && !l.includes("if (type === 'keydown'") ? [i] : []));
    expect(mmAt).toHaveLength(5);
    for (const i of mmAt) {
      expect(i, `matchMount.ts:${i + 1}`).toBeGreaterThan(binder);
      expect(i, `matchMount.ts:${i + 1}`).toBeLessThan(binderEnd);
      expect(mm[i]!.trim().startsWith('target.addEventListener('), `matchMount.ts:${i + 1}`).toBe(true);
    }
    expect(mm.filter((l) => l.includes('bindTestroomKeys()')).map((l) => l.trim().split(';')[0])).toEqual(['if (o.kbm !== undefined) bindTestroomKeys()']);
  });
  it("RVK-B: the replay viewer's group -- each entry one live line, every build's, on the viewer's own element, never the window, the global or the document", () => {
    const devFold = 'import.meta.en' + 'v.DEV';                       // split: the leak check's key-file name
    for (const [file, frag] of RVK_REPLAY_VIEWER) {
      expect(file.startsWith('modern/replays/'), file).toBe(true);
      const lines = readFileSync(resolve(SRC, file), 'utf-8').split('\n');
      const at = lines.flatMap((l, i) => (l.includes(frag) && keyListener(l) ? [i] : []));
      expect(at, `${file}: ${frag}`).toHaveLength(1);
      expect(lines[at[0]!]!, `${file}: ${frag}`).not.toMatch(/\b(?:window|win|globalThis|doc|document|view)\??\.addEventListener/);
      expect(lines.slice(Math.max(0, at[0]! - 14), at[0]! + 1).some((l) => l.includes(devFold)), `${file}: every build's`).toBe(false);
    }
    // Nothing else in the viewer's folder listens for a key: the group is the whole of it.
    for (const f of files.filter((x) => x.startsWith('modern/replays/'))) {
      const lines = readFileSync(resolve(SRC, f), 'utf-8').split('\n');
      const listeners = lines.filter((l) => keyListener(l));
      expect(listeners.filter((l) => !RVK_REPLAY_VIEWER.some(([file, frag]) => file === f && l.includes(frag))), f).toEqual([]);
    }
    // The review's finding 8: the transport's listeners sit on its `host`, so every caller must hand it the viewer's own box --
    // never the document's body nor a page's element -- or the group would widen through a caller. Every call in src/ is
    // `mountTransport(wrap, ...)` in the viewer, `wrap` its own `.cx-replay` box. This scan alone reads every `.ts` / `.tsx`
    // file under src/, every folder (`TRANSPORT_SCAN`, the RVK-B fold's finding 1); the gate's other checks read `files`.
    const calls = transportCalls(TRANSPORT_SCAN.map((f) => [f, readFileSync(resolve(SRC, f), 'utf-8')] as const));
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c, c).toMatch(VIEWER_TRANSPORT_CALL);
    const view = readFileSync(resolve(SRC, 'modern/replays/view.ts'), 'utf-8');
    expect(view.match(/const wrap = /g)).toHaveLength(1);
    expect(view).toContain("const wrap = el('div', 'cx-replay');");
    // No keyboard marker of the testing builds in it (`build_keyboard.test.ts` greps the built files for them).
    for (const f of files.filter((x) => x.startsWith('modern/replays/'))) expect(readFileSync(resolve(SRC, f), 'utf-8'), f).not.toMatch(/keyboardSite\(/);
  });
  it("the RVK-B fold (finding 1): the transport's host scan reads every .ts / .tsx under src/, not only the gate's folders", () => {
    const missed = everySource().filter((f) => !TRANSPORT_SCAN.includes(f));
    expect(missed, `unread: ${missed.slice(0, 5).join(', ')}`).toEqual([]);
    for (const f of ['replay/', 'agent/']) expect(TRANSPORT_SCAN.some((x) => x.startsWith(f)), f).toBe(true);
    // A later call in a folder the gate's `files` never read is caught, and is not the viewer's own.
    const late = transportCalls([['agent/late.ts', 'const t = mountTransport(document.body, client, {});'], ['replay/ok.ts', 'export function mountTransport(host: HTMLElement) {}']]);
    expect(late).toEqual(['agent/late.ts: const t = mountTransport(document.body, client, {});']);
    expect(late[0]).not.toMatch(VIEWER_TRANSPORT_CALL);
  });
  it('the launcher START listeners are live on every build', () => {
    // The registration sits outside the development-build fold. The token is split so this file does not carry the
    // leak check's key-file name (a backslash before it is not a word character, so a regex would be a hit).
    const devFold = 'import.meta.en' + 'v.DEV';
    for (const [file, frag] of LAUNCHER_START) {
      const lines = readFileSync(resolve(SRC, file), 'utf-8').split('\n');
      const at = lines.flatMap((l, i) => (l.includes(frag) && keyListener(l) ? [i] : []));
      expect(at, `${file}: ${frag}`).toHaveLength(1);
      const around = lines.slice(Math.max(0, at[0]! - 3), at[0]!);
      expect(around.some((l) => l.includes(devFold)), file).toBe(false);
    }
  });
  it('each gated site names its marker for the build test', () => {
    const all = files.map((f) => readFileSync(resolve(SRC, f), 'utf-8')).join('\n');
    for (const site of KEYBOARD_SITES) expect(all, site).toContain(`keyboardSite('${site}')`);
  });
  it("PR #5's review: the scan walks every folder of src/forge/; each geometry/ and panels/ entry names one live line, each popup's document handler Escape-only, Geometry mode's onKey behind the match", () => {
    for (const f of ['forge/geometry/editor.ts', 'forge/panels/stepMenu.ts', 'forge/panels/inspectorPanel.ts', 'forge/panels/scriptGraph.ts', 'forge/panels/textureInspector.ts']) expect(files, f).toContain(f);
    const isSub = (f: string): boolean => f.startsWith('forge/geometry/') || f.startsWith('forge/panels/');
    const sub = [...NOT_GAME_INPUT, ...OT_R68_FORGE, ...OPEN_MATCH_UNGUARDED].filter(([f]) => isSub(f));
    expect(sub).toHaveLength(13);
    const read = (f: string): string[] => readFileSync(resolve(SRC, f), 'utf-8').split(/\r?\n/);
    for (const [file, frag] of sub) expect(read(file).filter((l) => l.includes(frag) && keyListener(l)), `${file}: ${frag}`).toHaveLength(1);
    for (const [file, frag] of NOT_GAME_INPUT.filter(([f, x]) => isSub(f) && x.startsWith('doc.'))) {
      const lines = read(file);
      const at = lines.findIndex((l) => l.includes(frag));
      const name = frag.includes(', away,') ? 'const away = ' : 'const key = ';
      const from = lines.slice(0, at).map((l) => l.includes(name)).lastIndexOf(true);
      expect(from, `${file}:${at + 1}`).toBeGreaterThanOrEqual(0);
      if (name === 'const away = ') expect(ESCAPE_ONLY_AWAY.test(`${lines.slice(from, at).join('\n')}\n`), `${file}:${at + 1}`).toBe(true);
      else expect(ESCAPE_ONLY_KEY.test(lines[from]!), `${file}:${from + 1}`).toBe(true);
    }
    // Geometry mode's `onKey`: its first line refuses every key while the mode is off or a match is held (fbe25ad323).
    expect(read('forge/geometry/editor.ts').join('\n')).toMatch(/private onKey\(e: KeyboardEvent\): void \{\n\s*if \(!this\.active \|\| this\.deps\.matchHeld\(\) \|\| /);
  });
  it("FC2 B-5: the scan reads forge/shell/, and each of its exemptions names one live key listener line", () => {
    expect(files).toContain('forge/shell/dockShell.ts');
    const shell = [...NOT_GAME_INPUT, ...OT_R68_FORGE].filter(([file]) => file.startsWith('forge/shell/'));
    expect(shell.map(([file]) => file).sort()).toEqual(['forge/shell/cards.ts', 'forge/shell/cards.ts', 'forge/shell/dockShell.ts', 'forge/shell/dockShell.ts', 'forge/shell/panel.ts']);
    for (const [file, frag] of shell) {
      const hits = readFileSync(resolve(SRC, file), 'utf-8').split(/\r?\n/).filter((l) => l.includes(frag) && keyListener(l));
      expect(hits.length, `${file}: ${frag}`).toBe(1);
    }
  });
  it('the voice talk keys are a gated site of their own (SVC-22b; H87 VOICE-KEY: V in the round, R in the menus)', () => {
    expect(KEYBOARD_SITES).toContain('s2u-kb-voice');
    expect(files).toContain('voice/headset.ts');
  });
});

describe('a release build reads no key (vi.stubEnv DEV false)', () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const key = (target: EventTarget, code: string): void => {
    target.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  };
  it('the menus: an arrow key reaches the menus in a development build, not in a release', () => {
    for (const dev of [true, false]) {
      vi.stubEnv('DEV', dev);
      const page = new MenuPageInput();
      const canvas = document.createElement('canvas'); document.body.append(canvas);
      const detach = page.attach({ tap: () => null }, canvas, window);
      key(document, 'ArrowDown');
      expect(page.read().down.size > 0, `DEV ${dev}`).toBe(dev);
      detach(); canvas.remove();
    }
  });
  it('the soft keyboard: physical typing is queued in a development build, not in a release', () => {
    for (const dev of [true, false]) {
      vi.stubEnv('DEV', dev);
      const keys = new SoftKeyboardKeys();
      const detach = keys.attach(window, { isOpen: true } as never);
      key(window, 'KeyA');
      expect(keys.next() !== null, `DEV ${dev}`).toBe(dev);
      detach();
    }
  });
  it('explicit release text entry only queues USB typing while the original keyboard is open', () => {
    vi.stubEnv('DEV', false);
    const keys = new SoftKeyboardKeys(), state = { isOpen: false };
    const detach = keys.attach(window, state, true);
    key(window, 'KeyA'); expect(keys.next()).toBeNull();
    state.isOpen = true;
    key(window, 'KeyA'); expect(keys.next()).toMatchObject({ hid: 4 });
    key(window, 'ArrowUp'); expect(keys.next()).toBeNull();
    state.isOpen = false;
    key(window, 'KeyA'); expect(keys.next()).toBeNull();
    detach();
  });
  it("ENTER_OPENS_CHAT_ADAPTATION (the owner, 2026-11-15): the text entry's listener in a release build also queues Enter for the dispatch's step 6, only with no keyboard up on a screen that binds USBKBD_ENTER, and no other key", () => {
    vi.stubEnv('DEV', false);
    let binds = false;
    const keys = new SoftKeyboardKeys(() => 0), state = { isOpen: false };
    const screen = {};                                                                    // the showing screen's design when it binds the event
    const detach = keys.attach(window, state, true, () => (binds ? screen : null));
    key(window, 'Enter'); expect(keys.menuKey()).toBeNull();
    binds = true;
    for (const code of ['KeyA', 'Space', 'KeyX', 'ArrowUp', 'KeyT', 'Escape']) {
      key(window, code);
      expect([code, keys.menuKey(), keys.next()]).toEqual([code, null, null]);
    }
    key(window, 'Enter'); expect(keys.menuKey()).toBe(0x28);
    key(window, 'NumpadEnter'); expect(keys.menuKey()).toBe(0x58);
    detach();
    key(window, 'Enter'); expect(keys.menuKey()).toBeNull();
  });
  it('KEYBOARD-WHISPER (OT.R48): the online round text line reads keys in a release build only in an online round, and only the keys its USB map acts on', () => {
    vi.stubEnv('DEV', false);
    const shown: string[] = [];
    const line = new RoundTextLine({ hud: { postMessage: () => undefined, setTextLine: (t) => { shown.push(t); }, textLineText: () => shown.at(-1) ?? '', roundStarts: () => 0 }, whisper: () => undefined, actors: () => [], sender: () => null });
    let online = false;
    const detach = attachRoundTextKeys(window, line, () => online);
    key(window, 'KeyA'); expect(line.text).toBe('');
    online = true;
    key(window, 'KeyA'); expect(line.text).toBe('');                    // LATER 2020 (OT.R192): a letter opens no closed line
    key(window, 'Enter');                                                // Open text chat (Enter by default)
    key(window, 'KeyA'); expect(line.text).toBe('a');
    for (const code of ['ArrowUp', 'Tab', 'F1', 'NumpadEnter']) { key(window, code); expect(line.text, code).toBe('a'); }
    detach();
    key(window, 'KeyB'); expect(line.text).toBe('a');
  });
  it('OT.R62: the console launcher in a release build reads Escape only while a popup is open; the dev keymap stays unread, the menu keys act (MODAL-CLOSE, LR-30)', () => {
    vi.stubEnv('DEV', false);
    mountShell(document);
    const page = bootConsole(document, window, sampleAdapters(), { keymap: false });
    const ctl = page.ctl;
    const press = (key: string): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      document.dispatchEvent(e);
      return e;
    };
    // Enter, Space, o and p press START (`launcherStart.test.ts`); LR-30 (LR.R24) adds the menu keys (arrows, WASD, Escape /
    // Backspace as back: `lr30Keys.test.ts`). The keymap's other keys stay unread -- the game's keys are OT.R29's.
    for (const k of ['t', 'q', 'f', 'z']) {
      expect(press(k).defaultPrevented, k).toBe(false);
      expect([ctl.S.cat, ctl.S.item[HOME_CATEGORY], ctl.S.overlay, ctl.S.start], k).toEqual([HOME_CATEGORY, 0, null, 'idle']);
    }
    for (const k of ['Backspace', 'Escape']) {                       // back on Home: read, nothing to leave
      expect(press(k).defaultPrevented, k).toBe(true);
      expect([ctl.S.cat, ctl.S.item[HOME_CATEGORY], ctl.S.overlay, ctl.S.start], k).toEqual([HOME_CATEGORY, 0, null, 'idle']);
    }
    for (const k of ['ArrowDown', 'ArrowUp']) {
      expect(press(k).defaultPrevented, k).toBe(true);
      expect([ctl.S.cat, ctl.S.overlay, ctl.S.start], k).toEqual([HOME_CATEGORY, null, 'idle']);
    }
    ctl.S.item[HOME_CATEGORY] = 0;
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(ctl.S.cat).toBe(HOME_CATEGORY + 1);
    press('ArrowLeft');
    expect(ctl.S.cat).toBe(HOME_CATEGORY);
    ctl.openSignIn();
    ctl.render();
    for (const k of ['ArrowRight', 'Enter', 'Backspace']) { press(k); expect([ctl.S.overlay, ctl.S.si.persona], k).toEqual(['signin', 0]); }
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(ctl.S.overlay).toBeNull();
    page.dispose();
    document.body.replaceChildren();
  });
  it('the standalone taunt adapter cannot queue keys outside the text field or use modified gameplay chords', () => {
    const editor = new TauntEditor(), state = { isOpen: false };
    editor.session = { keyboard: { keyboard: state } } as never;
    const queue = (editor as unknown as { keys: unknown[] }).keys;
    editor.key(new KeyboardEvent('keydown', { code: 'KeyA' })); expect(queue).toEqual([]);
    state.isOpen = true;
    editor.key(new KeyboardEvent('keydown', { code: 'ArrowUp' })); expect(queue).toEqual([]);
    editor.key(new KeyboardEvent('keydown', { code: 'KeyA', ctrlKey: true })); expect(queue).toEqual([]);
    editor.key(new KeyboardEvent('keydown', { code: 'KeyA' })); expect(queue).toEqual([{ hid: 4, shift: false, capsLamp: false }]);
  });
  it('a release build\'s only key listener is the soft keyboard\'s text entry (beside the online round text line, OT.R48): the match\'s keys add none, and a key the original USB path does not take is not queued there (research 301 §6; the padFrame case: test/matchMount.test.ts, OT.R29)', () => {
    vi.stubEnv('DEV', false);
    const added: string[] = [];
    const target = new EventTarget();
    const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((type: string) => { added.push(type); }) as typeof target.addEventListener);
    const walk = new WalkMode(new FlyCamera(document.createElement('canvas')));
    walk.bindKey(target);
    expect(added.filter((t) => t.startsWith('key'))).toEqual([]);   // the match's keys: none in a release
    new ScoreboardKeys(() => true).bindKey(target);
    expect(added.filter((t) => t.startsWith('key'))).toEqual(['keydown', 'keyup']);   // LATER 2020: the scoreboard's bound hold, every build (OT.R192's page binds)
    spy.mockRestore();
    const keys = new SoftKeyboardKeys(), state = { isOpen: true };
    const detach = keys.attach(window, state, true);
    for (const code of ['ArrowUp', 'ArrowDown', 'F1', 'PageDown']) { key(window, code); expect(keys.next(), code).toBeNull(); }
    detach();
    walk.unbindKey();
  });
});

/**
 * RB-8 (the replay batch, KBM-2; OT.R114, RB.R4; a browser adaptation, product track): the test room reads the keyboard
 * and the mouse in every build while no online room is joined. Each class's keys attach under the literal gate or the
 * page's opt-in (`kbm`, the test room's `kbmAllowed('testroom', <its match client's URL>)`), and every press asks that
 * opt-in at its event, so the room going online makes them deaf at once. A class given no opt-in -- the front end's match
 * (`matchMount.ts`) -- reads no key in a release, as before. The markers stay under the literal gate alone.
 */
describe('RB-8: the test room reads its keys in a release build while its predicate holds (vi.stubEnv DEV false)', () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const down = (target: EventTarget, code: string, init: KeyboardEventInit = {}): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  };
  const up = (target: EventTarget, code: string): void => { target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })); };

  it('the camera built with a kbm predicate flies on W in a release; once the predicate is false, W is deaf and a held W is let go', () => {
    vi.stubEnv('DEV', false);
    let url: string | null = null;
    const fly = new FlyCamera(document.createElement('canvas'), { kbm: () => url === null || url === 'loopback:' });
    const flown = (): number => {
      fly.setPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
      for (let i = 0; i < 30; i++) fly.update(1 / 60);
      const p = fly.pose();
      return Math.hypot(p.x, p.y, p.z);
    };
    down(globalThis, 'KeyW');
    expect(flown()).toBeGreaterThan(0.1);
    url = 'wss://play.example.test/room/1';                         // the room joined an online room
    expect(flown(), 'a held W let go').toBe(0);
    down(globalThis, 'KeyW');
    expect(flown(), 'a fresh W deaf').toBe(0);
    up(globalThis, 'KeyW');
    url = 'loopback:';
    down(globalThis, 'KeyW');
    expect(flown()).toBeGreaterThan(0.1);
    up(globalThis, 'KeyW');
    fly.dispose();
  });

  it("a camera with no opt-in still reads no key in a release (the front end's match)", () => {
    vi.stubEnv('DEV', false);
    const fly = new FlyCamera(document.createElement('canvas'));
    fly.setPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
    down(globalThis, 'KeyW');
    for (let i = 0; i < 30; i++) fly.update(1 / 60);
    up(globalThis, 'KeyW');
    const p = fly.pose();
    expect(Math.hypot(p.x, p.y, p.z)).toBe(0);
    fly.dispose();
  });

  it('the walk on a kbm camera binds its keys in a release and asks the predicate at each press (G walks and flies)', () => {
    vi.stubEnv('DEV', false);
    let on = true;
    const added: string[] = [];
    const target = new EventTarget();
    const add = target.addEventListener.bind(target);
    const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((type: string, f: EventListener) => { added.push(type); add(type, f); }) as typeof target.addEventListener);
    const fly = new FlyCamera(document.createElement('canvas'), { kbm: () => on });
    const walk = new WalkMode(fly);
    walk.bindKey(target);
    spy.mockRestore();
    expect(added.filter((t) => t.startsWith('key'))).toEqual(['keydown', 'keyup']);
    expect(down(target, 'KeyG').defaultPrevented, 'G read').toBe(true);
    on = false;
    expect(down(target, 'KeyG').defaultPrevented, 'G deaf once the predicate is false').toBe(false);
    walk.unbindKey();
    fly.dispose();
  });

  it("the scoreboard's Tab in every build (LATER 2020); the tactical map's M with the opt-in in a release, deaf when it is false, none without it", () => {
    vi.stubEnv('DEV', false);
    let on = true;
    const board = new ScoreboardKeys(() => true);
    board.bindKey(window, () => on);
    down(window, 'Tab');
    expect(board.held()).toBe(true);
    up(window, 'Tab');
    on = false;
    down(window, 'Tab');
    expect(board.held(), 'LATER 2020: the bound hold, whatever the opt-in').toBe(true);
    up(window, 'Tab');
    board.unbindKey();
    const bare = new ScoreboardKeys(() => true);
    bare.bindKey(window);
    expect(down(window, 'Tab').defaultPrevented, 'LATER 2020: Tab taken from the focus walk, no opt-in needed').toBe(true);
    expect(bare.held()).toBe(true);
    up(window, 'Tab');
    expect(bare.held()).toBe(false);
    bare.unbindKey();
    on = true;
    const map = new TacMap(() => true);
    map.bindKey(window, () => 0, () => on);
    down(window, 'KeyM');
    expect(map.isOpen()).toBe(true);
    on = false;
    down(window, 'KeyM');
    expect(map.isOpen(), 'M deaf').toBe(true);
    map.unbindKey();
    const plain = new TacMap(() => true);
    plain.bindKey(window, () => 0);
    down(window, 'KeyM');
    expect(plain.isOpen(), 'no opt-in: no M in a release').toBe(false);
    plain.unbindKey();
  });

  it("the fire's R and the traversal's Q/E attach with the opt-in in a release and ask it at each press; none without it", () => {
    vi.stubEnv('DEV', false);
    let on = true;
    const kinds = (bind: (t: EventTarget) => void): string[] => {
      const added: string[] = [];
      const target = new EventTarget();
      const spy = vi.spyOn(target, 'addEventListener').mockImplementation(((type: string) => { added.push(type); }) as typeof target.addEventListener);
      bind(target);
      spy.mockRestore();
      return added.filter((t) => t.startsWith('key'));
    };
    const fire = new Fire({ grid: () => null, aim: () => ({ eye: [0, 0, 0], far: [0, 0, -1] }) } as unknown as ConstructorParameters<typeof Fire>[0]);
    expect(kinds((t) => fire.bindKey(t, () => on))).toEqual(['keydown']);
    expect(kinds((t) => fire.bindKey(t))).toEqual([]);
    fire.unbindKey();
    const walk = { mode: () => 'walk', useTraversal: () => undefined } as unknown as WalkMode;
    expect(kinds((t) => new TraversalPage(walk).bindKeys(t, () => on))).toEqual(['keydown', 'keyup']);
    expect(kinds((t) => new TraversalPage(walk).bindKeys(t))).toEqual([]);
    const live = new TraversalPage(walk);
    const target = new EventTarget();
    live.bindKeys(target, () => on);
    const held = (live as unknown as { held: Set<string> }).held;
    down(target, 'KeyQ');
    expect(held.has('KeyQ')).toBe(true);
    up(target, 'KeyQ');
    on = false;
    down(target, 'KeyE');
    expect(held.has('KeyE'), 'E deaf').toBe(false);
  });

  it("the source: main.ts builds its camera with the test room's predicate over its match client, and wraps each match key listener in it", () => {
    const main = readFileSync(resolve(SRC, 'main.ts'), 'utf-8');
    const lines = main.split('\n');
    const dev = 'import.meta.en' + 'v.DEV';                           // split: the leak check's key-file name
    expect(main).toMatch(/import \{ kbmAllowed, testroomKbmPage \} from '\.\/kbmScope';/);
    // RPM-2: framed as the launcher's replay world (`REPLAY_WORLD`), the page asks as the launcher, controller-only.
    expect(main).toContain("function testroomKbm(): boolean { return kbmAllowed(testroomKbmPage(REPLAY_WORLD !== null), net === null ? null : netUrl); }");
    // RPM-2 (its review's F1): the round's keyboard line is not online in the replay world, whose 'replay:' NetPage joins
    // no room, so a viewer's typing after a click on the frame is not swallowed by the frame's HUD line.
    expect(main).toContain('online: () => net !== null && !solo && !REPLAY_WORLD,');
    const ctor = lines.findIndex((l) => l.includes('new FlyCamera('));
    expect(lines.slice(ctor, ctor + 6).join('\n')).toMatch(/\bkbm: testroomKbm,/);
    // Every key listener main.ts attaches is under the literal gate or wrapped in the predicate's gate.
    const listeners = lines.flatMap((l, i) => (keyListener(l) ? [i] : []));
    expect(listeners.length).toBeGreaterThanOrEqual(6);
    for (const i of listeners) {
      const line = lines[i]!;
      expect(line.includes('testroomKeys(') || lines.slice(Math.max(0, i - 14), i + 1).some((l) => l.includes(dev)), `main.ts:${i + 1}`).toBe(true);
    }
    const wrapped = listeners.filter((i) => lines[i]!.includes('testroomKeys('));
    expect(wrapped.length).toBeGreaterThanOrEqual(6);                 // I and the exchange, its release, 1-5, B, X and its release
    // Each NetPage the page makes records its URL beside it, so the predicate reads the room it joined.
    const made = lines.flatMap((l, i) => (/\bnet = new NetPage\(/.test(l) ? [i] : []));
    expect(made.length).toBeGreaterThanOrEqual(4);
    for (const i of made) expect(lines.slice(Math.max(0, i - 3), i).some((l) => /netUrl = /.test(l)), `main.ts:${i + 1}`).toBe(true);
    // The wrapper's gate: the literal fold or the predicate, asked at the event; a key's release always passes.
    expect(main).toContain(`function testroomKeys<E extends Event>(f: (e: E) => void, release = false): (e: E) => void { return (e) => { if (release || ${dev} || testroomKbm()) f(e); }; }`);
    // The page's chrome keys (the backtick, F) and its other classes' keys are handed the predicate.
    expect(main).toContain('ui.onChromeToggle(testroomKbm);');
    expect(main).toContain('ui.onFullscreen(testroomKbm);');
    expect(main).toContain('traversal.bindKeys(globalThis, testroomKbm);');
    expect(main).toContain('tacMap.bindKey(globalThis, () => fly.pose().yaw, testroomKbm);');
    expect(main).toContain('scoreboardKeys.bindKey(globalThis, testroomKbm);');
    expect(main).toContain('fire.bindKey(globalThis, testroomKbm);');
  });

  it("the source: each class's gate is the literal fold or its opt-in, and the press asks the opt-in again", () => {
    const src = (f: string): string => readFileSync(resolve(SRC, f), 'utf-8');
    const dev = 'import.meta.en' + 'v.DEV';
    for (const f of ['fireCore.ts', 'tacMap.ts']) {                    // LATER 2020: scoreboardKeys.ts left the list (OT_R192_PAGE_BINDS)
      expect(src(f), f).toContain(`if (${dev} || kbm !== null) {`);
      expect(src(f), f).toContain(`if (!${dev} && !this.kbm?.()) return;`);
    }
    expect(src('traversalPage.ts')).toContain(`if (!${dev} && kbm === null) return;`);
    expect(src('traversalPage.ts')).toContain(`if (!${dev} && !kbm?.()) return;`);
    expect(src('walk.ts')).toContain(`if (!${dev} && !this.kbm) return;`);
    expect(src('ui.ts').split(`if (!${dev} && !kbm?.()) return;`)).toHaveLength(3);   // the backtick and F
  });
});

describe('LATER 2020: the scoreboard holds on its page bind (OT.R192; a browser adaptation), every build', () => {
  afterEach(() => { vi.unstubAllEnvs(); localStorage.clear(); });
  const down = (code: string, init: KeyboardEventInit = {}): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(e);
    return e;
  };
  const up = (code: string): void => { window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })); };
  it('rebound to B: B holds, Tab does nothing; cleared: no key holds; Ctrl+Tab never; a blur lets go', () => {
    vi.stubEnv('DEV', false);
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...parseFeatureBinds(null), scoreboard: [{ kind: 'key', code: 'KeyB' }, null] }));
    const board = new ScoreboardKeys(() => true);
    board.bindKey(window);
    expect(down('Tab').defaultPrevented).toBe(false);
    expect(board.held()).toBe(false);
    up('Tab');
    expect(down('KeyB').defaultPrevented).toBe(true);
    expect(board.held()).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(board.held()).toBe(false);
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...parseFeatureBinds(null), scoreboard: [null, null] }));
    down('Tab'); down('KeyB');
    expect(board.held()).toBe(false);
    localStorage.clear();
    expect(down('Tab', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(board.held()).toBe(false);
    expect(down('Tab', { shiftKey: true }).defaultPrevented).toBe(true);   // Shift+Tab held showed the board before, as Tab
    expect(board.held()).toBe(true);
    up('Tab');
    expect(board.held()).toBe(false);
    board.unbindKey();
  });
  it('a key aimed at a text field is the field\'s', () => {
    const board = new ScoreboardKeys(() => true);
    board.bindKey(window);
    const input = document.createElement('input'); document.body.append(input);
    const e = new KeyboardEvent('keydown', { code: 'Tab', bubbles: true, cancelable: true });
    input.dispatchEvent(e);
    expect([e.defaultPrevented, board.held()]).toEqual([false, false]);
    input.remove();
    board.unbindKey();
  });
});

describe('LATER 2020: the damage report key while the board is held (Tab + D; OT.R192, a browser adaptation)', () => {
  afterEach(() => { localStorage.clear(); });
  const down = (code: string): KeyboardEvent => { const e = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }); window.dispatchEvent(e); return e; };
  const up = (code: string): void => { window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })); };
  it('hold(): D counts only pressed while the board is held; let go, or the board let go, ends it; D alone is not taken', () => {
    const board = new ScoreboardKeys(() => true);
    board.bindKey(window);
    expect(down('KeyD').defaultPrevented).toBe(false);                   // D before the board: not the report's
    down('Tab');
    expect(board.hold()).toEqual({ select: true, report: false });       // held from before: no press
    up('KeyD');
    expect(down('KeyD').defaultPrevented).toBe(true);
    expect(board.hold()).toEqual({ select: true, report: true });
    up('KeyD');
    expect(board.hold()).toEqual({ select: true, report: false });
    down('KeyD');
    up('Tab');
    expect(board.hold()).toEqual({ select: false, report: false });
    up('KeyD');
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...parseFeatureBinds(null), damageReport: [{ kind: 'key', code: 'KeyG' }, null] }));
    down('Tab'); down('KeyD');
    expect(board.hold().report).toBe(false);                            // rebound: D is not it, G is
    down('KeyG');
    expect(board.hold().report).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(board.hold()).toEqual({ select: false, report: false });
    board.unbindKey();
  });
  it('a tap between two frames counts once (box aw2020-ebac26f68, J3 :322: the second Tab + D lost, the report stuck open)', () => {
    // hold() is read once a frame (`damagePanelFrame`); a press whose keydown and keyup both land before the next read
    // (Playwright's press, a quick tap at a low frame rate) is one press, as Tab + I's is (`damagePanelKey`, on the event)
    const board = new ScoreboardKeys(() => true);
    board.bindKey(window);
    down('Tab');
    expect(board.hold()).toEqual({ select: true, report: false });
    down('KeyD'); up('KeyD');                                            // a whole tap before the frame
    expect(board.hold()).toEqual({ select: true, report: true });        // the frame sees it once
    expect(board.hold()).toEqual({ select: true, report: false });       // and no more
    down('KeyD'); up('KeyD');
    up('Tab'); down('Tab');                                              // the board let go before the frame: the tap goes with it
    expect(board.hold()).toEqual({ select: true, report: false });
    down('KeyD'); up('KeyD');
    window.dispatchEvent(new Event('blur'));                             // so does a blur
    expect(board.hold()).toEqual({ select: false, report: false });
    board.unbindKey();
  });
});
