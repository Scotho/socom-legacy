import { controllerLabelFamily, isSteamFamily } from '../../controllerLabels';
import { CROUCH_BIND, FEATURE_BIND_BASE, PRONE_BIND, STICK_BIND_BASE, TEACH_IDLE_MS_ADAPTATION, draftStepOf, type PadBinding, type Slot } from '../../padBinding';
import { KEY_READ_FEATURES, PAGE_FEATURES, triggerName, type PageFeature, type Trigger } from '../../padExtras';
import { TEACH_STEPS, type TeachStep } from '../../padLayout';
import { MENU_REQUIRED, STANCE_MODE_ABOUT, STANCE_MODE_WORDS, controllerStanceMode, defaultController } from '../../startupSettings';
import { GLYPH, P, btn, dpad, esc, ico, shoulder, type FaceButton } from '../icons';
import { REMAP_CROUCH_ROW, REMAP_PRONE_ROW, REMAP_STANCE_ROW, remapActionOfRow, remapActionRow, remapDeadRightRow, remapDeadRow, remapDeadSide, remapExtraAt, remapExtras, remapFeatureAt, remapOwnRows, remapStickAt, type Adapters, type ConsoleState, type RemapExtra } from '../state';
import { pressurePad, type PressureDiagnostics, type PressureHidMode, type PressureLinkStatus } from '../../pressurePad';
import { pressureOnWindows } from '../../pressureDetect';
import { screenHead } from './head';
import { PAD_ART } from './padArt';

/**
 * SS-1's D2 and REVIEW-1's F3 (a browser adaptation, product track): the browser's dead zone -- this browser's pad
 * calibration before the game's own curve -- by one name on Options > Controller and on Button mapping, apart from the
 * card's Dead zone (CONTROLLER OPTIONS' DEAD ZONE, "In the game"). The controller's taste call, 2026-11-07.
 */
export const PAD_DEAD_ZONE_LABEL = 'Pad dead zone (this browser)';
/**
 * LATER 1962 (R386, the owner's word via the main controller, 2026-12-02; a browser adaptation): the pad's dead zone one
 * row per stick. Each row writes its own stick's value; a fresh profile, or one saved before the split, has both at its
 * one dead zone.
 */
export const PAD_DEAD_ZONE_LABELS = { left: 'Left stick dead zone (this browser)', right: 'Right stick dead zone (this browser)' } as const;
/** LATER 1962: a dead-zone row's reset sets both sticks; its toast says so (then the percentage). */
export const PAD_DEAD_ZONES_RESET_WORDS = 'Both sticks’ dead zones reset to';
/** PZG (finding 14): what the browser's zone does -- a pure drift guard (`../../controllerInput` `calibrateStick`). */
export const PAD_DEAD_ZONE_ABOUT = 'Ignores stick drift; does not change the game’s response. It is a drift guard only: stick feel is the Stick preset (Recruit / Sailor / Seal / Custom) under Settings › Controller › Layout and aiming.';

/**
 * The button mapping screen (CX-14 of the console launcher plan; CX.R13, OT.R60: the overlay is this console, and its
 * mapping view is the console's own): a pushed screen, as Browse rooms and the replays list are, opened from Settings >
 * Controller's Button mapping row. It draws `../../padBinding` `PadBinding` -- the machine lifted out of the setup page's
 * Controller view (retired with CX-26) -- in the console's own parts only: the ScreenHead (with the pad's line,
 * the Readout's check), an ActionList item per logical button with its bound button's glyph on the right (`../icons`
 * `btn` for the face buttons, the shoulder key for L1 / R1 / L2 / R2, the d-pad's glyph, the button's name otherwise),
 * the OptionRows' rollers for the Stance mode and the stick dead zone (STANCE-TOP, DEAD-UP), the Crouch and Prone binds'
 * rows between them in SEPARATE (STM.R1; SEP-ROWS: under the switch, sliding open and shut with it), and the aside. A
 * listened row says what it waits for and the seconds left; the conflict's question and Restore defaults are the console's Confirm (`./overlay`);
 * the legend's prompts are `./legend`'s. The rows sit in their own scroll container (`data-scroll`, CX-11).
 *
 * LATER 380 (the owner's word, 2026-10-23: "more visual and cohesive ... the ps4 controller the socom2legacy-teaser had
 * and hold button style remapping with as many button icons reused as possile and a clean and pleasing ui"): the screen
 * is drawn round the controller (`./padArt`, one swappable drawing, H313). The focused row's button glows on it, the
 * buttons held light up on it and on the rows they drive, a button clicked on it focuses its row; a binding is a hold
 * (`../../padLayout` `HOLD_TO_BIND_MS_ADAPTATION`), its ring filling round the button held. A pad of another layout is taught on
 * the same screen ("teach me your pad", `teachHtml`): the step's button or stick glows on the drawing with the hold's
 * ring. A browser adaptation with no original (OT.R28): nothing of the game's behaviour.
 */

/**
 * The rows round the sixteen actions (`../state`'s, by mode: STM.R1; the Stance mode first, STANCE-TOP; SEPARATE's Crouch
 * and Prone under it, SEP-ROWS; the dead zone under them, DEAD-UP).
 */
export { REMAP_CROUCH_ROW, REMAP_PRONE_ROW, REMAP_STANCE_ROW, remapActionEnd, remapActionOfRow, remapActionRow, remapDeadRightRow, remapDeadRow, remapDeadSide, remapOwnRows, remapRowAcrossModes } from '../state';
/** The bind rows and what each listens for (PP-5), shown in SEPARATE only (STM.R1). */
const BIND_ROWS: readonly (readonly [row: number, bind: number])[] = [[REMAP_CROUCH_ROW, CROUCH_BIND], [REMAP_PRONE_ROW, PRONE_BIND]];
/**
 * The bind `row` listens for in `mode` (the saved one by default): Crouch's or Prone's in SEPARATE, none in COMBINED,
 * where those rows are not drawn and the row numbers past the last action are the extras' (STM.R1; was the fixed
 * `REMAP_BIND_OF_ROW`).
 */
export function remapBindOfRow(row: number, mode = controllerStanceMode()): number | undefined {
  return mode === 'separate' ? BIND_ROWS.find(([r]) => r === row)?.[1] : undefined;
}

/**
 * OBF-10b's review (1; players use a controller only): the rows after the screen's own, each an action a pad reaches
 * with the d-pad and Cross (and a click): Teach again, for a pad of another layout read through a layout (taught, or
 * built in -- a wrong built-in entry is undone by it). A browser adaptation (OT.R28).
 */
export { remapExtraAt, remapExtras, remapFeatureAt, remapRowCount, remapSlotRow, type RemapExtra } from '../state';
/** OBF-13: Finish's confirmation, on the toast once the screen has closed. */
export const REMAP_FINISH_TOAST = 'Button mapping saved.';
type FixedExtra = 'teach' | 'pressureSetup' | 'finish';
/** DS3-SXS UI: the one row's sub line while nothing is connected (connected, it is the link's status). */
export const PRESSURE_ROW_IDLE_SUB = 'Set up step by step: DualShock 3 pressure';
/** DS3-SXS UI: the old Connect row's words, now on the setup screen's Connect step. */
export const PRESSURE_CONNECT_ABOUT = 'Connect a DualShock 3 on a USB cable to read real button pressure. Choose it in the browser; if the page asks, press Triangle firmly once so it learns the buttons. Once its pressure is seen, SEPARATE puts Crouch (light) and Prone (firm) on Triangle. On Windows it needs DsHidMini in SXS mode.';
/** LATER 2013 (i): the page re-opens a pad it was already allowed on each load (`../../pressurePad` `reopen`). */
export const PRESSURE_CONNECT_NOTE = 'USB interface 054c:0268, Chromium browsers. Once allowed here, it reconnects by itself when a page loads, while it stays plugged in.';
const EXTRA_WORDS: Readonly<Record<FixedExtra, { title: string; sub: string; about: string; note: string }>> = {
  // DS3-SXS UI (the owner, 2026-11-29 ~23:00Z: "Roll this in with the connect pressure sens"): ONE row, always present
  // (`../state` `remapExtras`), that opens the Pressure controller setup; the old Connect row's words are on its screen.
  pressureSetup: { title: 'Pressure controller', sub: PRESSURE_ROW_IDLE_SUB, about: 'A guided check of each step a DualShock 3 needs for pressure: the browser, the driver (DsHidMini on Windows), the cable, SXS mode, Connect, and a live test of Triangle. Nothing is sent to the controller until you choose Connect.', note: '' },
  finish: { title: 'Finish', sub: 'Done: every change is already saved', about: 'Close the button mapping and go back. Each binding was saved as you made it.', note: 'Saved to this browser, for this controller.' },
  teach: { title: 'Teach again', sub: 'Learn this controller’s buttons again', about: 'This controller uses another layout. Teach it again if a button does the wrong thing: hold each button the screen asks for until its ring fills.', note: 'Saved to this browser, for this controller.' },
};

/**
 * PAD-DS3 (a browser adaptation, OT.R28): the Connect row's line by `PressureLinkStatus` (`../../pressurePad`), the next
 * steps shown when nothing arrives, and the help line for players. No cause is claimed that the code does not know.
 */
export const PRESSURE_STATUS_SUB: Readonly<Record<PressureLinkStatus, string>> = {
  none: 'PlayStation USB through WebHID',
  connecting: 'Connecting... allow the controller in the browser',
  starting: 'Connected: waking the controller...',
  waiting: 'Connected: waiting for the controller...',
  silent: 'Connected, but no input yet',
  // LATER 2018: the order not known yet (a native pad never settled): the one firm press, never 'lightly' (a light press
  // cannot settle it). With the order known the line is PRESSURE_REPORTS_ORDERED_SUB (`pressureStatusSub`).
  reports: 'Connected: press Triangle firmly once',
  pressure: 'Pressure seen (Triangle: light = crouch, firm = prone)',
  unreadable: 'Connected, but its reports cannot be read',
  refused: 'Connected, but its pressure reads are refused',
};
/**
 * LATER 2018 (DS3-TRIANGLE-NO-LOCK; a browser adaptation, OT.R28): 'reports' with the button order already known (the SXS
 * preset, or an order saved before: `../../pressurePad` `ordered`) -- no press is asked.
 */
export const PRESSURE_REPORTS_ORDERED_SUB = 'Connected: reading the controller';
/** LATER 2018: the link's status line, by whether the button order is known (null: not said, read as unknown). */
export function pressureStatusSub(status: PressureLinkStatus, ordered: boolean | null = null): string {
  return status === 'reports' && ordered ? PRESSURE_REPORTS_ORDERED_SUB : PRESSURE_STATUS_SUB[status];
}
/** LATER 2018: the toast once Connect opened the pad -- the firm press asked only while the button order is unknown. */
export function pressureConnectedToast(ordered: boolean): string {
  return ordered ? 'USB pressure connected.' : 'USB pressure connected. Press Triangle firmly once to finish.';
}
/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- nothing of the game): how to put a DualShock 3 in DsHidMini's
 * SXS mode, the one mode this page reads on Windows (the owner's pad, 2026-11-29; research 373), in the Control app's own
 * words. Each Windows line below that names the fix carries it.
 */
export const PRESSURE_SXS_FIX = 'In DsHidMini Control, select the controller, set HID Device Mode to SXS, choose Apply, and restart Windows if it asks.';
/**
 * DS3-PRESSURE (b), DS3-SXS: the 'unreadable' state's next steps. Off Windows, the native path's (the reports are not the
 * wired DualShock 3's report 1 of 48 bytes, or Triangle's presses never settled a button order,
 * `../../pressurePad` `PRESSURE_UNREADABLE_PRESSES_ADAPTATION`; untested on hardware). On Windows the row says the pad is
 * not in SXS mode (`PRESSURE_NOT_SXS_SUB`, `PRESSURE_NOT_SXS_STEPS`): there a readable report comes only through
 * DsHidMini's SXS mode, so another shape is another DsHidMini mode (SDF, GPJ) or another driver.
 */
export const PRESSURE_UNREADABLE_STEPS = 'Reports arrive, but not as a DualShock 3 sends them over USB (report 1 of 48 bytes). A driver or tool may be changing them: plug the pad straight in by USB, close Steam Input or any tool that holds it, then choose Connect again.';
export const PRESSURE_NOT_SXS_SUB = 'Connected, but not in SXS mode';
/** DS3-SXS review F2: 'unreadable' with the device in SXS mode -- a feature report of another length, or presses that settle no order. */
export const PRESSURE_SXS_UNREADABLE_SUB = 'Connected in SXS mode, but its reports cannot be read';
export const PRESSURE_SXS_UNREADABLE_STEPS = 'Reports arrive in SXS mode, but this page cannot read them. Copy the Diagnostics line into a bug report, then unplug the controller, plug it in again and choose Connect again.';
export const PRESSURE_NOT_SXS_STEPS = `Not in SXS mode: on Windows this page reads a DualShock 3 only in DsHidMini's SXS mode. ${PRESSURE_SXS_FIX} Then choose Connect again.`;
/**
 * PAD-DS3, DS3-SXS: the 'silent' state's next steps. On Windows a silent pad means no DsHidMini: Windows' own driver
 * refuses SDL's wake from user mode (the owner's pad, 2026-11-28: err 87 on feature reports 0xF2, 0xF5 and 0xF4), so
 * nothing ever arrives. Elsewhere the native path's steps (untested on hardware).
 */
export const PRESSURE_SILENT_STEPS = 'Nothing has arrived from the controller. Try: plug it straight in with a USB cable; close Steam Input or any tool that holds the pad; use Chrome or Edge; then choose Connect again. Untested on this system.';
export const PRESSURE_SILENT_WINDOWS = 'Nothing has arrived from the controller. On Windows a DualShock 3 needs DsHidMini: Windows\' own driver cannot start it for the browser. Install DsHidMini, set the controller to SXS mode, then choose Connect again.';
/** DS3-SXS: the 'refused' state's next steps -- under SXS the feature report reads fail (`PRESSURE_SXS_REFUSED_POLLS_ADAPTATION`). */
export const PRESSURE_REFUSED_STEPS = 'The controller is connected, but it refuses to give its pressure. Unplug it and plug it in again, check that DsHidMini Control shows it in SXS mode, then choose Connect again.';
/** PAD-DS3 (the approved mock's section 3): the Stance mode row's hint for a controller that gives no pressure. */
export const NO_PRESSURE_HINT = 'No pressure on this controller: COMBINED taps or holds Triangle; SEPARATE gives Crouch and Prone their own buttons.';
/**
 * DS3-PRESSURE (c) (product track; a browser adaptation, OT.R28): the Stance mode row's line when the Connect row is absent
 * though a pad is present (`../../pressureDetect` `pressureConnectAbsent`): no WebHID in this browser, or a pad that may be
 * a DualShock 3 behind a driver that shows it as another pad.
 */
export const PRESSURE_ABSENT_NO_WEBHID = 'Pressure needs Chrome or Edge on a computer: this browser cannot read it.';
/** DS3-SXS: the likeliest wrapper on Windows is DsHidMini's own default, XInput (045e:02ff on the owner's host). */
export const PRESSURE_ABSENT_WRAPPED = `If this is a DualShock 3, it is not in SXS mode (DsHidMini's default is XInput). ${PRESSURE_SXS_FIX} Steam Input or DS4Windows can also show it as another pad.`;
/** DS3-SXS review F4: the same off Windows, where DsHidMini does not run -- a tool showing the pad as another, untested. */
export const PRESSURE_ABSENT_WRAPPED_OTHER = 'If this is a DualShock 3, a tool such as Steam Input may be showing it as another pad. Close that tool and plug the controller in by USB.';
/** DS3-PRESSURE (c), review F4: the absent Connect row's line by the reason and the platform ('' when nothing to say). */
export function pressureAbsentWords(why: 'no-webhid' | 'wrapped' | null, windows: boolean = pressureOnWindows()): string {
  return why === 'no-webhid' ? PRESSURE_ABSENT_NO_WEBHID : why === 'wrapped' ? (windows ? PRESSURE_ABSENT_WRAPPED : PRESSURE_ABSENT_WRAPPED_OTHER) : '';
}
/** DS3-SXS: Windows reads it through DsHidMini's SXS mode; other systems by the native path, untested on hardware. */
export const PRESSURE_HELP = 'Pressure needs a DualShock 3 on a USB cable, in Chrome or Edge. On Windows, install DsHidMini and set the controller to SXS mode; other systems need no driver (untested). Bluetooth is untested; Firefox, Safari, DS4 and DualSense give no pressure. Only Triangle\'s light (crouch) and firm (prone) press uses it; everyone else uses SEPARATE or COMBINED.';
/**
 * DS3-PRESSURE (d) (product track; a browser adaptation, OT.R28): pressure is seen but the Stance mode is not SEPARATE, the
 * one mode that reads it (`../../controllerInput` `StancePress`; COMBINED reads Triangle on or off) -- the row says so in
 * place of "Pressure seen (light = crouch ...)", which would be false there. The mode is never switched for the player:
 * a saved choice stands (the auto default sets SEPARATE only where none is saved, `applyPressureDefault`).
 */
export const PRESSURE_SEPARATE_NEEDED = 'Pressure seen. Set Stance mode to SEPARATE for light/firm Triangle';
const PRESSURE_SEPARATE_NEEDED_ABOUT = `${PRESSURE_SEPARATE_NEEDED}. COMBINED reads Triangle as on or off; your saved Stance mode is kept until you change it on the Stance mode row.`;
/**
 * The Connect row's sub line, its aside's about, and its note (the help line, always). DS3-SXS: `windows`
 * (`../../pressureDetect` `pressureOnWindows`) picks the Windows lines for the silent and unreadable states.
 */
export function pressureConnectWords(status: PressureLinkStatus, mode: string = controllerStanceMode(), windows: boolean = pressureOnWindows(), hid: PressureHidMode | null = null, ordered: boolean | null = null): { sub: string; about: string; note: string } {
  if (status === 'pressure' && mode !== 'separate') return { sub: PRESSURE_SEPARATE_NEEDED, about: PRESSURE_SEPARATE_NEEDED_ABOUT, note: PRESSURE_HELP };
  // DS3-SXS: a state that needs the player's hand (silent, unreadable or not in SXS mode, refused) points at the walkthrough.
  // Review F2: by the device's mode -- SXS that cannot be read is no "not in SXS mode".
  if (status === 'unreadable' && hid === 'sxs') return { sub: PRESSURE_SXS_UNREADABLE_SUB, about: PRESSURE_SXS_UNREADABLE_STEPS, note: PRESSURE_HELP };
  if (status === 'unreadable' && windows) return { sub: PRESSURE_NOT_SXS_SUB, about: PRESSURE_NOT_SXS_STEPS, note: PRESSURE_HELP };
  const about = status === 'silent' ? (windows ? PRESSURE_SILENT_WINDOWS : PRESSURE_SILENT_STEPS)
    : status === 'unreadable' ? PRESSURE_UNREADABLE_STEPS : status === 'refused' ? PRESSURE_REFUSED_STEPS
      : status === 'none' ? EXTRA_WORDS.pressureSetup.about : PRESSURE_CONNECT_ABOUT;
  // DS3-SXS UI: not connected, the one row's own line; else the link's status.
  // LATER 2018: no press asked once the button order is known (`pressureStatusSub`).
  return { sub: status === 'none' ? PRESSURE_ROW_IDLE_SUB : pressureStatusSub(status, ordered), about, note: PRESSURE_HELP };
}

/**
 * BIND-COLUMN (product track; a browser adaptation, OT.R28, OT.R169; the owner, 2026-11-29: "get rid of our old extra binds
 * ui and turn it into a new second column in the button mapping UI ... add a new feature to unbind an item by clicking on
 * the row and unholding escape"): the two slots' words -- the columns' heads, the "Page features" group, a slot's listen,
 * the hold that clears a slot (`UNBIND_HOLD_MS_ADAPTATION`: Escape or Circle held on a slot; a tap is Back), a same-thumb
 * combo's warning (Q3: allowed), and the toast once a slot is set or cleared. The screen keeps its name, Button mapping
 * (the owner, 2026-11-29: "Just leave it as is for now").
 */
export const REMAP_COLUMN_WORDS = ['Primary', 'Second'] as const;
export const REMAP_FEATURES_GROUP = 'Page features';
export const REMAP_SAME_THUMB_WARNING = 'One thumb presses both: allowed, but hard to reach.';
/** The hold that clears the slot chosen: Escape or Circle held this long (a browser adaptation; the owner's "about 1 s"). */
export const UNBIND_HOLD_MS_ADAPTATION = 1000;
/** The second slot's (or a page feature's) listen line, before its seconds. */
export const REMAP_SECOND_HOLD_WORDS = 'Hold a button, or one then another for a combo, or press a key…';
/** The words a page feature's row says of itself (its aside). */
export const FEATURE_ABOUT: Readonly<Record<PageFeature, string>> = {
  streamer: 'Turns Streamer mode on or off, with its toast. Ctrl+Shift+S by default; it works in a text field too.',
  mic: 'Turns Use microphone in game on or off.',
  nameTags: 'Switches the name tags between Original and Modern. Applies from the next match.',
  clanTags: 'Shows or hides the clan tags in the names drawn in play. Applies from the next match.',
  joinLeave: 'Turns the join and leave lines on or off. Applies from the next match.',
  rangeReadout: 'Turns the range readout on or off. Applies from the next match.',
  scoreboard: 'Shows the scoreboard while held, in a match. Tab by default; no controller needed. Keyboard keys only.',
  chatAll: 'Opens the text chat line in an online match, empty. Enter by default; in the lobby it opens the chat too. Keyboard keys only.',
  chatTeam: 'Opens the text chat line in an online match for your team only (the line starts with /). Slash by default. Keyboard keys only.',
  damageReport: 'While the scoreboard is held after a round (or waiting to respawn), switches to the damage report and back. D by default; left unbound if D is already in use. Keyboard keys only.',
};
/**
 * The features' note. LATER 2020 (MISSION OT.R192): BIND-COLUMN R1's typing-key warning ("works offline only", and these
 * words' "type in chat instead") is gone -- in an online round a key types only once the chat line is opened by its page
 * bind (`../../roundTextLine` `ROUND_CHAT_BOUND_OPENERS_ADAPTATION`), so a letter, a digit, a symbol or Space works online.
 */
export const FEATURE_NOTE = 'A browser adaptation, not part of the game. Saved to this browser, for every controller. A key works at any time (while the chat line is open, it types there); a controller button works in a match.';
/**
 * The fresh review's SF-3: the four rows read by their own key listeners (`../../padExtras` `KEY_READ_FEATURES`) take a
 * keyboard key only (a controller button is refused at the listen, `../../padBinding` `KEY_READ_PAD_REFUSED_WORDS`): their
 * aside's slot words and note, in place of `SLOT_ABOUT` and `FEATURE_NOTE`.
 */
export const KEY_READ_SLOT_ABOUT = 'Choose a slot with Left and Right, then press Cross and press the keyboard key that should do this; a controller button is not taken here. Hold Escape or Circle on a slot to clear it.';
export const KEY_READ_FEATURE_NOTE = 'A browser adaptation, not part of the game. Saved to this browser, for every controller. Keyboard keys only: no controller needed (while the chat line is open, a key types there).';
export const SLOT_ABOUT = 'Choose a slot with Left and Right, then press Cross and hold the controller button that should do this until its ring fills -- in Second, hold one and then another for a combo -- or press a key. Hold Escape or Circle on a slot to clear it. L1 and R1 together cancel.';
export const SLOT_NOTE = 'Saved to this browser, for this controller. A key works only while a controller is connected; the sticks and the mouse cannot be bound.';
/** The toast once a slot is set or cleared. */
export function slotSetWords(b: PadBinding, action: number, slot: Slot): string {
  const name = `${b.bindName(action)}${slot === 1 ? ' (second)' : ''}`;
  const t = b.slotTrigger(action, slot);
  return t ? `${name} now uses ${b.triggerWords(t)}.` : slot === 0 && !featureAction(action) ? `${name} unbound.` : `${name} cleared.`;
}
const featureAction = (action: number): boolean => action >= FEATURE_BIND_BASE;

/** LATER 380: the lock of a pad of another layout not yet taught, and the teach panel's words. */
export const TEACH_LOCK_WORD = 'Teach this controller';
export const TEACH_LOCK_LINE = 'This controller uses another layout. Teach it its buttons first: press any button on it to begin.';
/** LATER 2019: the lock's line once the pass was skipped (a press no longer begins it: the row does). */
export const TEACH_DECLINED_LINE = 'This controller uses another layout. Choose Teach this controller to teach it its buttons.';
/** LATER 2019: the toast once Skip left the pass before the menus' steps were taught. */
export const TEACH_SKIPPED_WORDS = 'Teaching skipped. Choose Teach this controller to teach it later.';
/** The delta review of aa57ac6f9b, S3: the toast once Skip cancelled a re-teach (the pad keeps the layout it had, SF-1). */
export const TEACH_CANCELLED_WORDS = 'Teaching cancelled. The controller keeps the buttons it had.';
/** LATER 2019: the Teach row's words for an unrecognised pad not yet taught (its pass skipped). */
const TEACH_FIRST_EXTRA = { title: TEACH_LOCK_WORD, sub: 'Learn this controller’s buttons', about: 'This controller uses another layout. Teach it its buttons: hold each button the screen asks for until its ring fills. Skip leaves the steps at any time.', note: 'Saved to this browser, for this controller.' };

/**
 * WM-9 (a browser adaptation, the product track): a binding asked of a pad of another layout not yet taught -- the pass
 * begins, said in these words -- and a listen the machine refused while the pass runs. Never a silent no-op.
 */
export const TEACH_FIRST_WORDS = 'This controller uses another layout: teach it its buttons first.';
export const TEACH_BUSY_WORDS = 'Finish teaching this controller first, or choose Skip.';

/**
 * WM-9 (a browser adaptation, the product track): what the conflict's Confirm offers. On a rebind that conflicts with a
 * button the menus need (START, Cross, Circle, the d-pad: `MENU_REQUIRED`), Replace is unavailable and Swap is first --
 * or, where the listening action has no button to give, Swap is unavailable too and Cancel is first; `resolveConflict`'s
 * two refusals (`../../controllerInput`) are read here, not changed, and stay the machine's backstop. Any other conflict
 * offers every answer, Cancel first (OT.R60). `menu` is the occupied menu button's name, `old` the listening action's
 * button (-1 none). Answers null without a question.
 */
export interface ConflictOffer { menu: string | null; old: number; available: readonly [boolean, boolean, boolean]; first: number }
export function conflictOffer(b: PadBinding): ConflictOffer | null {
  const q = b.question();
  if (!q) return null;
  // BIND-COLUMN: a key or a trigger another slot holds -- no menu button loses its pad button there; Swap where it fits.
  if (q.occupiedSlot !== undefined) return { menu: null, old: -1, available: [q.swap !== false, true, true], first: 2 };
  const menu = MENU_REQUIRED[q.occupied] ?? null;
  const old = b.input.config.bindings[q.action] ?? -1;
  if (!menu) return { menu, old, available: [true, true, true], first: 2 };
  const swap = old >= 0;
  return { menu, old, available: [swap, false, true], first: swap ? 0 : 2 };
}

/**
 * Why the rows cannot change: no pad chosen, or one of another layout not yet taught (LATER 380) -- but (LATER 2019 half
 * 2, the owner's "bind rows directly") one whose pass was skipped, whose rows bind its raw inputs into a draft
 * (`PadBinding.drafting`): no lock, its rows drawn by `draftRow` and the missing line on the aside.
 */
export function remapLock(b: PadBinding): { word: string; line: string } | null {
  if (!b.raw) return { word: 'Connect a controller', line: 'Connect a controller, then press a button.' };
  if (!b.usable() && !b.drafting()) return { word: TEACH_LOCK_WORD, line: b.teachDeclined() ? TEACH_DECLINED_LINE : TEACH_LOCK_LINE };
  return null;
}

/**
 * LATER 2019 half 2 (R509 part B; R523's draft; a browser adaptation, OT.R28): a drafting pad's words -- its rows' unset
 * word, the aside, and the line naming the menus' buttons not yet set (empty once none is missing: the pad then taught).
 */
export const DRAFT_UNSET_WORD = 'Not set';
export const DRAFT_ABOUT = 'This controller uses another layout. Press Cross on a row, then hold the controller\'s button that should be it until its ring fills -- for a stick, push it that way. Any order. Hold Escape on a row to clear it.';
export const DRAFT_NOTE = 'Saved to this browser, for this controller, as it is set.';
export function draftMissingLine(missing: readonly string[]): string {
  return missing.length ? `Set ${missing.join(', ')} to use this controller in the menus and in a match. Until then the keyboard and mouse drive the menus.` : '';
}
/** A drafting row's listen id: an action's own, a stick row's `STICK_BIND_BASE` + its axis; -1 for any other row. */
function draftAction(b: PadBinding, row: number): number {
  const action = remapActionOfRow(row);
  if (action >= 0) return action;
  const stick = remapStickAt(b, row);
  return stick === null ? -1 : STICK_BIND_BASE + stick;
}
/** The drawing's button a pass's step is on: its own, or a stick's cap. */
const stepKey = (x: TeachStep): number => (x.kind === 'button' ? x.target : x.target < 2 ? 10 : 11);

const FACE: readonly FaceButton[] = ['cross', 'circle', 'square', 'triangle'];

/** A standard button as the console draws it: a face glyph, a shoulder key, the d-pad's glyph, or its name. */
export function buttonGlyph(b: PadBinding, physical: number): string {
  const family = controllerLabelFamily(b.raw?.id ?? '');
  if ((isSteamFamily(family) || family === 'xbox') && physical >= 0 && physical <= 11) return shoulder(b.label(physical).split(' / ')[0]!);
  const face = FACE[physical];
  if (face) return btn(face);
  if (physical >= 4 && physical <= 7) return shoulder(['L1', 'R1', 'L2', 'R2'][physical - 4]!);
  if (physical === 12 || physical === 13) return `<span class="cx-remap__dpad" title="${esc(b.label(physical))}">${dpad('v')}<span class="cx-remap__dir">${physical === 12 ? 'Up' : 'Down'}</span></span>`;
  if (physical === 14 || physical === 15) return `<span class="cx-remap__dpad" title="${esc(b.label(physical))}">${dpad('h')}<span class="cx-remap__dir">${physical === 14 ? 'Left' : 'Right'}</span></span>`;
  return esc(b.label(physical));
}

/** The listened row's line while the conflict's Confirm asks (no countdown behind the dialog). */
export const REMAP_ASKING_WORDS = 'Answer the question';
/** LATER 380: a listened row's line once its button is released: hold the new one (BIND-COLUMN: or press a key). */
export const REMAP_HOLD_WORDS = 'Hold a button or press a key…';

/** The seconds a listen has left, whole and rounded up (12 at its start). */
export const secondsLeft = (b: PadBinding): number => Math.ceil(b.remaining() / 1000);

/** The dead zone's roller: 0-40 % in steps of 1 %, as Options' Pad dead zone (this browser) (`../adapters/options` `padDead`). */
export const DEAD_VALUES = Array.from({ length: 41 }, (_, i) => `${i}%`);

/** A bind's button (`CROUCH_BIND`, `PRONE_BIND`; -1 unbound). */
export const bindButton = (b: PadBinding, bind: number): number => (bind === CROUCH_BIND ? b.crouch() : b.prone());

/** The physical button a row drives (-1 for none, or a tuner's row). */
export function rowPhysical(b: PadBinding, row: number): number {
  const action = remapActionOfRow(row);
  if (action >= 0) return b.actions()[action]?.physical ?? -1;
  const bind = remapBindOfRow(row);
  return bind === undefined ? -1 : bindButton(b, bind);
}

/** LATER 380, the drawing's way back: the first row a physical button drives (an action's, then a bind's shown: STM.R1), or -1. */
export function rowOfPhysical(b: PadBinding, physical: number): number {
  const action = b.actions().findIndex((x) => x.physical === physical);
  if (action >= 0) return remapActionRow() + action;
  if (controllerStanceMode() !== 'separate') return -1;
  for (const [row, bind] of BIND_ROWS) if (bindButton(b, bind) === physical) return row;
  return -1;
}

/** A bind's aside line: unbound, or the action its button replaces in the match, and when it acts. */
function bindNote(b: PadBinding, bind: number): string {
  const c = bindButton(b, bind);
  if (c < 0) return 'Unbound by default. Press Cross, then hold the button; Square unbinds it.';
  const replaced = b.actions().filter((x) => x.physical === c).map((x) => x.name);
  const when = bind === CROUCH_BIND ? 'Release to toggle crouch.' : 'Press to go prone, or to stand up from prone.';
  return `Replaces ${replaced.join(', ') || 'the original action'}. ${when}`;
}

/** A listened row's line: let go, then hold; the question; or the lock's line. BIND-COLUMN: a second slot's own. */
function listenLine(b: PadBinding, lock: { line: string } | null, listening: boolean): string {
  if (listening && b.question()) return REMAP_ASKING_WORDS;
  if (listening && b.listeningSlot() === 1 || listening && b.listening() >= FEATURE_BIND_BASE) {
    const mod = b.comboModifier();
    if (!b.released() && b.raw) return `Release all buttons… ${secondsLeft(b)} s`;
    return mod >= 0 ? `${b.label(mod)} held: now another for a combo, or keep holding… ${secondsLeft(b)} s` : `${b.raw ? REMAP_SECOND_HOLD_WORDS : 'Press a key…'} ${secondsLeft(b)} s`;
  }
  if (listening) return `${b.released() ? REMAP_HOLD_WORDS : 'Release all buttons…'} ${secondsLeft(b)} s`;
  return lock ? lock.line : '';
}

/** BIND-COLUMN: a trigger as the console draws it: a button's glyph, a combo's two, a key's name; empty, its word. */
function triggerGlyph(b: PadBinding, t: Trigger | null, slot: Slot): string {
  if (!t) return `<span class="cx-remap__none">${slot === 0 ? 'Unbound' : 'None'}</span>`;
  if (t.kind === 'key') return `<kbd class="cx-remap__key">${esc(triggerName(t))}</kbd>`;
  if (t.kind === 'combo') return `${buttonGlyph(b, t.modifier)}<span class="cx-remap__plus">+</span>${buttonGlyph(b, t.button)}`;
  return buttonGlyph(b, t.button);
}

/** The unbind hold's progress (0-1) on the focused slot, or null while none is held. */
function unbindProgress(s: ConsoleState, b: PadBinding): number | null {
  const at = s.rm.unbindAt;
  if (at === undefined) return null;
  return Math.max(0, Math.min(1, (b.now() - at) / UNBIND_HOLD_MS_ADAPTATION));
}

/**
 * BIND-COLUMN: a row's two slots (the primary first), each a click that focuses it and listens (`remapslot`); the chosen
 * one marked while its row is focused, the listened one marked, the unbind hold's bar on the chosen one while held.
 */
function slotsHtml(s: ConsoleState, b: PadBinding, row: number, action: number, focused: boolean, listening: boolean, primaryAttrs = ''): string {
  const col = s.rm.col ?? 0;
  const hold = focused ? unbindProgress(s, b) : null;
  return `<span class="cx-remap__slots">${([0, 1] as const).map((slot) => {
    const t = b.slotTrigger(action, slot);
    const cls = ['cx-remap__slot', slot === 0 ? 'cx-item__state' : 'cx-remap__slot--second', focused && col === slot ? 'is-chosen' : '', listening && b.listeningSlot() === slot ? 'is-listening' : '', !t && slot === 0 ? 'is-alert' : ''].filter(Boolean).join(' ');
    const bar = hold !== null && col === slot ? `<span class="cx-remap__unbind" style="width:${Math.round(hold * 100)}%"></span>` : '';
    return `<span class="${cls}" data-act="remapslot" data-i="${row}" data-c="${slot}" aria-label="${esc(`${REMAP_COLUMN_WORDS[slot]}: ${b.slotName(action, slot)}`)}"${slot === 0 ? primaryAttrs : ''}>${triggerGlyph(b, t, slot)}${bar}</span>`;
  }).join('')}</span>`;
}

/**
 * A bind's row (Crouch, Prone): listened for as an action's (`PadBinding.listen`). SEP-ROWS: drawn in COMBINED too, folded
 * (`shown` false) -- no row of the screen's then: no act, no focus key, never focused -- so its group can slide shut.
 */
function bindRow(s: ConsoleState, b: PadBinding, i: number, lock: { line: string } | null, live: ReadonlySet<number>, shown = true): string {
  const bind = remapBindOfRow(i, 'separate')!;
  const name = b.bindName(bind);
  const focused = shown && s.rm.row === i;
  const listening = b.listening() === bind;
  const physical = bindButton(b, bind);
  // PS2P: Crouch and Prone on one pressure button -- its light and its firm press (`PadBinding.pressureSplit`).
  const sub = listenLine(b, lock, listening) || (b.pressureSplit() ? (bind === CROUCH_BIND ? 'Light press' : 'Firm press') : '');
  // PS2P fold (seat 5d, 2026-11-01): Crouch unbound while pressure is active is still crouched by the light press of
  // Prone's button -- the row says so instead of Unbound, so the screen tells the truth.
  const light = bind === CROUCH_BIND && physical < 0 ? b.pressureLight() : -1;
  const drawn = light >= 0 ? `Light press (${b.label(light)})` : b.label(physical);
  const label = `${name}: ${drawn}${listening ? ', listening' : ''}`;
  const hooks = shown ? `data-act="remaprow" data-i="${i}" data-fk="remap-${i}"` : 'tabindex="-1"';
  return `<li><button type="button" class="cx-item ${focused ? 'is-focused' : ''} ${lock ? 'is-disabled' : ''} ${physical >= 0 && live.has(physical) ? 'is-live' : ''}" ${hooks} aria-label="${esc(label)}">
          <span class="cx-item__text"><span class="cx-item__title">${esc(name)}</span>${sub ? `<span class="cx-item__sub">${esc(sub)}</span>` : ''}</span>
          <span class="cx-item__state" data-glyph="${physical}">${light >= 0 ? esc(drawn) : buttonGlyph(b, physical)}</span>
        </button></li>`;
}

/** Action `i`'s row (`remapActionRow() + i`: STANCE-TOP, SEP-ROWS). */
function actionRow(s: ConsoleState, b: PadBinding, i: number, lock: { line: string } | null, live: ReadonlySet<number>): string {
  const x = b.actions()[i]!;
  const row = remapActionRow() + i;
  if (b.drafting()) return draftRow(s, b, row, i);
  const focused = s.rm.row === row;
  const listening = b.listening() === i;
  // The seat's fold (OVERLAY-CONSOLE): while the conflict's Confirm asks, the listen is held (`PadBinding.step` waits for
  // the answer), so the row asks for the answer instead of counting seconds down behind the dialog.
  const second = b.slotTrigger(i, 1);
  const sub = listenLine(b, lock, listening) || (second?.kind === 'combo' && second.warning === 'same-thumb' ? REMAP_SAME_THUMB_WARNING : x.custom ? 'Changed from the default' : '');
  const label = `${x.name}: ${b.slotName(i, 0)}; second: ${b.slotName(i, 1)}${listening ? ', listening' : ''}`;
  return `<li><button type="button" class="cx-item cx-remap__row ${focused ? 'is-focused' : ''} ${lock ? 'is-disabled' : ''} ${x.physical >= 0 && live.has(x.physical) ? 'is-live' : ''}" data-act="remaprow" data-i="${row}" data-fk="remap-${row}" aria-label="${esc(label)}">
          <span class="cx-item__text"><span class="cx-item__title">${esc(x.name)}</span>${sub ? `<span class="cx-item__sub">${esc(sub)}</span>` : ''}</span>
          ${slotsHtml(s, b, row, i, focused, listening, ` data-glyph="${x.physical}"`)}
        </button></li>`;
}

/**
 * LATER 2019 half 2: a drafting pad's row -- an action's or a stick direction's: its primary the raw input set in the
 * draft (or Not set), listened for as the pass captures it; its second waiting for the pad taught.
 */
function draftRow(s: ConsoleState, b: PadBinding, row: number, action: number, extra = ''): string {
  const name = b.bindName(action);
  const focused = s.rm.row === row;
  const listening = b.listening() === action;
  const words = b.draftWords(action);
  const stick = draftStepOf(action)?.kind === 'axis';
  const sub = listening
    ? `${b.released() ? (stick ? 'Push the stick that way and hold it…' : 'Hold the controller\'s button…') : 'Release all buttons…'} ${secondsLeft(b)} s`
    : !words && draftStepOf(action)?.required ? 'The menus need it' : '';
  const hold = focused ? unbindProgress(s, b) : null;
  const bar = hold !== null ? `<span class="cx-remap__unbind" style="width:${Math.round(hold * 100)}%"></span>` : '';
  const shown = words ?? DRAFT_UNSET_WORD;
  const cls = ['cx-remap__slot', 'cx-item__state', focused ? 'is-chosen' : '', listening ? 'is-listening' : '', words ? '' : 'is-alert'].filter(Boolean).join(' ');
  return `<li><button type="button" class="cx-item cx-remap__row ${focused ? 'is-focused' : ''}" data-act="remaprow" data-i="${row}" data-fk="remap-${row}"${extra ? ` data-extra="${extra}"` : ''} data-draft aria-label="${esc(`${name}: ${shown}${listening ? ', listening' : ''}`)}">
          <span class="cx-item__text"><span class="cx-item__title">${esc(name)}</span>${sub ? `<span class="cx-item__sub">${esc(sub)}</span>` : ''}</span>
          <span class="cx-remap__slots"><span class="${cls}" data-act="remapslot" data-i="${row}" data-c="0" aria-label="${esc(`${REMAP_COLUMN_WORDS[0]}: ${shown}`)}">${words ? `<span class="cx-remap__key">${esc(words)}</span>` : `<span class="cx-remap__none">${esc(DRAFT_UNSET_WORD)}</span>`}${bar}</span><span class="cx-remap__slot cx-remap__slot--second" aria-hidden="true"><span class="cx-remap__none">None</span></span></span>
        </button></li>`;
}

/** BIND-COLUMN: a page feature's row (the "Page features" group): its name, a browser adaptation, its two slots. Never locked. */
function featureRow(s: ConsoleState, b: PadBinding, row: number, f: PageFeature): string {
  const k = PAGE_FEATURES.findIndex((x) => x.id === f);
  const action = FEATURE_BIND_BASE + k;
  const name = PAGE_FEATURES[k]!.name;
  const focused = s.rm.row === row;
  const listening = b.listening() === action;
  const sub = listenLine(b, null, listening) || 'Browser adaptation';
  return `<li><button type="button" class="cx-item cx-remap__row ${focused ? 'is-focused' : ''}" data-act="remaprow" data-i="${row}" data-fk="remap-${row}" data-extra="feature:${f}" aria-label="${esc(`${name}: ${b.slotName(action, 0)}; second: ${b.slotName(action, 1)}${listening ? ', listening' : ''}`)}">
          <span class="cx-item__text"><span class="cx-item__title">${esc(name)}</span><span class="cx-item__sub">${esc(sub)}</span></span>
          ${slotsHtml(s, b, row, action, focused, listening)}
        </button></li>`;
}

/**
 * SEP-ROWS (the owner, 2026-11-11; a browser adaptation): SEPARATE's Crouch and Prone as one group under the Stance mode
 * switch -- open in SEPARATE; in COMBINED folded to no height, inert and hidden from a reader, its rows no rows of the
 * screen's (`bindRow`'s `shown`). Always drawn, keyed, so the in-place patch keeps it and the class change slides it
 * (`../console.css` `.cx-remap__sep`: the design system's base duration and ease, none under reduced motion).
 */
function sepGroupHtml(s: ConsoleState, b: PadBinding, open: boolean, lock: { line: string } | null, live: ReadonlySet<number>): string {
  return `<li class="cx-remap__sep ${open ? 'is-open' : ''}" data-key="remap-sep"${open ? '' : ' inert aria-hidden="true"'}><div class="cx-remap__sep-clip"><ul class="cx-remap__seplist" role="list" aria-label="Stance binds">
          ${bindRow(s, b, REMAP_CROUCH_ROW, lock, live, open)}${bindRow(s, b, REMAP_PRONE_ROW, lock, live, open)}
        </ul></div></li>`;
}

function rollerRow(s: ConsoleState, i: number, label: string, value: string, changed: boolean, lock: { word: string } | null): string {
  const focused = s.rm.row === i;
  return `<li><div class="cx-roller ${focused ? 'is-focused' : ''} ${lock ? 'is-locked' : ''}" data-act="remaprow" data-i="${i}" data-fk="remap-${i}" role="group" aria-label="${esc(label)}: ${esc(lock?.word ?? value)}" tabindex="-1">
            <span class="cx-roller__label">${esc(label)}</span>
            <span class="cx-roller__ctl"><button type="button" data-act="remapstep" data-i="${i}" data-d="-1" aria-label="Previous value">${ico('left')}</button><span class="cx-roller__value ${changed && !lock ? 'is-changed' : ''}">${esc(lock?.word ?? value)}</span><button type="button" data-act="remapstep" data-i="${i}" data-d="1" aria-label="Next value">${ico('right')}</button></span>
          </div></li>`;
}

/** An extra row (OBF-10b's review): a plain action item, its Cross (or click) its act. BIND-COLUMN: a page feature's has two slots. */
function extraRow(s: ConsoleState, b: PadBinding, i: number, kind: RemapExtra): string {
  if (kind.startsWith('feature:')) return featureRow(s, b, i, kind.slice(8) as PageFeature);
  if (kind.startsWith('stick:')) return draftRow(s, b, i, STICK_BIND_BASE + Number(kind.slice(6)), kind);   // LATER 2019 half 2
  const w = kind === 'pressureSetup' ? { ...EXTRA_WORDS.pressureSetup, ...pressureConnectWords(b.pressureStatus(), undefined, undefined, b.pressureMode(), pressurePad.ordered()) }
    : kind === 'teach' && !b.usable() ? TEACH_FIRST_EXTRA : EXTRA_WORDS[kind as FixedExtra];
  return `<li><button type="button" class="cx-item ${s.rm.row === i ? 'is-focused' : ''}" data-act="remaprow" data-i="${i}" data-fk="remap-${i}" data-extra="${kind}" aria-label="${esc(w.title)}">
          <span class="cx-item__text"><span class="cx-item__title">${esc(w.title)}</span><span class="cx-item__sub">${esc(w.sub)}</span></span>
        </button></li>`;
}

/**
 * DS3-PRESSURE (f) (product track; a browser adaptation, OT.R28): the Connect row's copyable readout -- the last input
 * report's ID, length and first eight bytes in hex, and the row's state -- for a player to paste into a report. Drawn as
 * plain selectable text on the row's aside, as of its last redraw (a status change, a press).
 */
export function pressureDiagLine(status: PressureLinkStatus, d: PressureDiagnostics | null, mode: PressureHidMode | null = null): string {
  // DS3-SXS: the device's mode first, where known; under SXS the last feature report 0 read, and the failed reads in a row.
  const m = d?.mode ?? mode;
  const parts = ['Diagnostics:'];
  if (m) parts.push(`mode ${m} ·`);
  parts.push(d && d.reportId >= 0 ? `report ID ${d.reportId} · ${d.length} bytes · ${d.head} ·` : 'no report yet ·');
  const f = d?.feature;
  if (f) parts.push(`feature 0 · ${f.length ? `${f.length} bytes · ${f.head}` : 'none read'} ·${f.failures ? ` ${f.failures} failed ·` : ''}`);
  parts.push(`state ${status}`);
  return parts.join(' ');
}

/** DS3-PRESSURE (c): the Connect row absent while a pad is present -- why, after the no-pressure hint ('' when nothing to say). */
function absentLine(b: PadBinding): string {
  const line = pressureAbsentWords(b.pressureAbsent());
  return line ? ` ${line}` : '';
}

/** The aside: what the focused row does, and where it is saved (or why it is locked). */
function asideHtml(s: ConsoleState, b: PadBinding, lock: { line: string } | null): string {
  const r = s.rm.row;
  const extra = remapExtraAt(b, r);
  const bind = remapBindOfRow(r);
  // STM.R1: the Stance mode's tooltip is `STANCE_MODE_ABOUT`, one line per mode (the console has no hover: the aside is
  // the focused row's tooltip); Crouch and Prone are SEPARATE's, where Triangle does no stance while Prone is bound (the
  // review's F1: not "it starts on Triangle's button", false for a SEPARATE read from storage).
  const feature = remapFeatureAt(b, r);
  // LATER 2019 half 2: a drafting pad's binding rows say how they bind; every row then names what is still missing.
  const drafting = b.drafting();
  const drafted = drafting ? draftAction(b, r) : -1;
  const [head, about, note] = drafted >= 0
    ? [b.bindName(drafted), DRAFT_ABOUT, DRAFT_NOTE]
    : feature
    ? [PAGE_FEATURES.find((f) => f.id === feature)!.name, `${FEATURE_ABOUT[feature]} ${KEY_READ_FEATURES.has(feature) ? KEY_READ_SLOT_ABOUT : SLOT_ABOUT}`,
      KEY_READ_FEATURES.has(feature) ? KEY_READ_FEATURE_NOTE : FEATURE_NOTE]
    : extra === 'pressureSetup' ? [EXTRA_WORDS.pressureSetup.title, pressureConnectWords(b.pressureStatus(), undefined, undefined, b.pressureMode()).about, PRESSURE_HELP]
    : extra === 'teach' && !b.usable() ? [TEACH_FIRST_EXTRA.title, TEACH_FIRST_EXTRA.about, TEACH_FIRST_EXTRA.note]
    : extra ? [EXTRA_WORDS[extra as FixedExtra].title, EXTRA_WORDS[extra as FixedExtra].about, EXTRA_WORDS[extra as FixedExtra].note]
    : remapDeadSide(r)
    ? [PAD_DEAD_ZONE_LABELS[remapDeadSide(r)!], PAD_DEAD_ZONE_ABOUT, 'Saved to this browser, for this controller.']
    : r === REMAP_STANCE_ROW
      // the review's finding 5: no "No pressure" hint while the Connect row is offered for this pad (a DS3 not yet connected)
      ? ['Stance mode', STANCE_MODE_ABOUT, b.pressureCapable() || b.pressureConnectable() ? 'Saved to this browser, for every controller.' : `Saved to this browser, for every controller. ${NO_PRESSURE_HINT}${absentLine(b)}`]
      : bind === CROUCH_BIND
        ? ['Crouch', 'A button of its own for crouch, as emulator players bind it.', bindNote(b, CROUCH_BIND)]
        : bind === PRONE_BIND
          ? ['Prone', 'A button of its own for prone, as emulator players bind it. Choosing SEPARATE gives it Triangle\'s button if it has none; while it is bound, Triangle changes no stance.', bindNote(b, PRONE_BIND)]
          : [b.actions()[remapActionOfRow(r)]?.name ?? '', SLOT_ABOUT, SLOT_NOTE];
  return `<aside class="cx-aside" aria-label="About this binding">
        <div class="cx-readout__head">${esc(head)}</div>
        <p>${esc(about)}</p>
        <p class="cx-aside__note">${esc(lock && !feature && extra !== 'teach' ? lock.line : note)}</p>${drafting ? `
        <p class="cx-aside__note is-alert" data-draft-missing>${esc(draftMissingLine(b.draftMissing()))}</p>` : ''}
      </aside>`;
}

/** The ring's circumference factor: a hold's progress drawn as the stroke's dash (`pathLength` 100). */
const RING = 100;

/** What a button on the drawing shows: the action it drives (-1: none, drawn free), and a bind it carries. */
export interface PadMark { readonly action: number; readonly bind: '' | 'C' | 'P' }
/** A button's part in the teach pass: the one asked now, taught, still to teach, or none. */
export type PadTeachMark = 'now' | 'taught' | 'todo' | '';

/** The chip's radius on each button, in the drawing's units: the face and d-pad wide, the sticks' caps, the shoulders'. */
const chipR = (i: number): number => (i <= 3 ? 8.5 : i <= 7 ? 5.6 : i <= 9 ? 4.6 : i <= 11 ? 8 : 7.5);
const SHOULDER = ['L1', 'R1', 'L2', 'R2'] as const;
/** The d-pad's arrows: the console's chevron (`P.right`) turned to each direction, up, down, left, right. */
const DIR_TURN = [-90, 90, 180, 0] as const;
/** SELECT's and START's chips are pills, wide enough for the whole word (half their width, half their height). */
const PILL = { w: 11.5, h: 4.4 } as const;

/** Action `a`'s glyph inside a chip of radius `r` at (`x`, `y`): the console's own marks (`../icons`), drawn small. */
function chipGlyph(a: number, x: number, y: number, r: number): string {
  const box = (vb: number, inner: string, cls: string): string => `<svg class="cx-pad__glyph ${cls}" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" viewBox="0 0 ${vb} ${vb}">${inner}</svg>`;
  const face = FACE[a];
  if (face) return box(26, GLYPH[face], `cx-btn--${face}`);
  if (a >= 12 && a <= 15) return box(24, P.right.replace('<path ', `<path transform="rotate(${DIR_TURN[a - 12]} 12 12)" `), 'is-dpad');
  const word = a >= 4 && a <= 7 ? SHOULDER[a - 4]! : a === 8 ? 'SELECT' : a === 9 ? 'START' : a === 10 ? 'L3' : 'R3';
  return `<text class="cx-pad__word" x="${x}" y="${y}" font-size="${word.length > 2 ? 4.2 : r}">${word}</text>`;
}

/**
 * The controller drawing (`./padArt`), the screen's hero. The body's silhouette a step lighter than the panel, Sony's line
 * art over it (white line work for a dark ground, masking a rect so its lines take the console's text token,
 * `.cx-pad__art`), and on each standard button a chip with the glyph of the action it drives -- the console's own marks
 * (`../icons`; the shoulders', SELECT's and START's only where the drawing's own print does not say it: moved, free,
 * lit or held); `is-moved` where that action is not the button's own, `is-free` where it drives none -- `is-lit` the
 * button the focused row drives (or the pass's step), `is-down` the buttons held now, its ring filled by the hold's
 * progress. In the teach pass the chips say the pass instead: the button asked now (`is-now`, its halo pulsing), taught
 * (a tick), still to teach (outlined). Each button is a click that focuses the row it drives (`remappad`); the rows stay
 * the accessible list, so the drawing is one image to a screen reader.
 */
export function padDiagram(o: { lit: number; down: ReadonlySet<number>; ring: { at: number; progress: number } | null; stickArrow?: { at: number; dir: 'right' | 'down' } | null; label: string; marks?: readonly PadMark[] | null; teach?: readonly PadTeachMark[] | null }): string {
  const keys = PAD_ART.keys.map((k, i) => {
    const r = chipR(i);
    const m = o.marks?.[i];
    const t = o.teach?.[i] ?? '';
    const state = o.teach ? `is-teach${t ? ` is-${t}` : ''}` : m ? (m.action < 0 ? 'is-free' : m.action !== i ? 'is-moved' : '') : '';
    const cls = ['cx-pad__key', i === o.lit ? 'is-lit' : '', o.down.has(i) ? 'is-down' : '', state].filter(Boolean).join(' ');
    const halo = t === 'now' ? `<circle class="cx-pad__halo" cx="${k.x}" cy="${k.y}" r="${r + 4}"/>` : '';
    const inner = o.teach
      ? (t === 'taught' ? `<svg class="cx-pad__glyph is-tick" x="${k.x - r}" y="${k.y - r}" width="${2 * r}" height="${2 * r}" viewBox="0 0 24 24">${P.check}</svg>` : '')
      : m && m.action >= 0 ? chipGlyph(m.action, k.x, k.y, r) : '';
    const bind = !o.teach && m?.bind ? `<g class="cx-pad__bind"><circle cx="${k.x + r * 0.8}" cy="${k.y - r * 0.8}" r="3.2"/><text x="${k.x + r * 0.8}" y="${k.y - r * 0.8}" font-size="4">${m.bind}</text></g>` : '';
    const ring = o.ring && o.ring.at === i ? `<circle class="cx-pad__ring" cx="${k.x}" cy="${k.y}" r="${Math.max(k.r, r) + 3.5}" pathLength="${RING}" stroke-dasharray="${Math.round(o.ring.progress * RING)} ${RING}" transform="rotate(-90 ${k.x} ${k.y})"/>` : '';
    const chip = i === 8 || i === 9
      ? `<rect class="cx-pad__chip" x="${k.x - PILL.w}" y="${k.y - PILL.h}" width="${2 * PILL.w}" height="${2 * PILL.h}" rx="${PILL.h}"/>`
      : `<circle class="cx-pad__chip" cx="${k.x}" cy="${k.y}" r="${r}"/>`;
    return `<g class="${cls}" data-act="remappad" data-p="${i}" data-pad-key="${i}"><circle class="cx-pad__hit" cx="${k.x}" cy="${k.y}" r="${Math.max(k.r, r) + 1}"/>${halo}${chip}${inner}${bind}${ring}</g>`;
  }).join('');
  const arrow = o.stickArrow ? (() => {
    const k = PAD_ART.keys[o.stickArrow.at]!;
    const [dx, dy] = o.stickArrow.dir === 'right' ? [1, 0] : [0, 1];
    return `<path class="cx-pad__arrow" d="M${k.x + dx * 9} ${k.y + dy * 9} l${dx * (k.r + 4)} ${dy * (k.r + 4)}" />`;
  })() : '';
  return `<svg class="cx-pad" viewBox="-6 -6 ${PAD_ART.width + 12} ${PAD_ART.height + 12}" role="img" aria-label="${esc(o.label)}">
          <title>${esc(PAD_ART.title)}</title>
          <mask id="cx-pad-art" maskUnits="userSpaceOnUse" x="0" y="0" width="${PAD_ART.width}" height="${PAD_ART.height}"><image href="${esc(PAD_ART.href)}" width="${PAD_ART.width}" height="${PAD_ART.height}"/></mask>
          <path class="cx-pad__body" transform="${PAD_ART.body.transform}" d="${PAD_ART.body.d}"/>
          <rect class="cx-pad__art" width="${PAD_ART.width}" height="${PAD_ART.height}" mask="url(#cx-pad-art)"/>
          ${keys}${arrow}
        </svg>`;
}

/** What each button on the drawing shows (`padDiagram`'s `marks`): the action driving it, its own first, and a bind (SEPARATE's: STM.R1a). */
export function padMarks(b: PadBinding): PadMark[] {
  const acts = b.actions();
  const binds = controllerStanceMode() === 'separate';
  return PAD_ART.keys.map((_, p) => ({
    action: acts[p]?.physical === p ? p : acts.findIndex((x) => x.physical === p),
    bind: !binds ? '' : b.crouch() === p ? 'C' : b.prone() === p ? 'P' : '',
  }));
}

/** Each button's part in the pass (`padDiagram`'s `teach`): a stick's steps are its cap's; now, then to teach, then taught. */
export function padTeachMarks(t: { step: number; taught: readonly boolean[] } | null): PadTeachMark[] {
  const rank: Record<PadTeachMark, number> = { now: 3, todo: 2, taught: 1, '': 0 };
  const out: PadTeachMark[] = PAD_ART.keys.map(() => '');
  TEACH_STEPS.forEach((x, i) => {
    const k = x.kind === 'button' ? x.target : x.target < 2 ? 10 : 11;
    const m: PadTeachMark = !t ? 'todo' : i === t.step ? 'now' : t.taught[i] ? 'taught' : i > t.step ? 'todo' : '';
    if (k < out.length && rank[m] > rank[out[k]!]) out[k] = m;
  });
  return out;
}

/** The face, shoulder and d-pad glyph of a standard button, without a pad's own words (the pass's step). */
function stepGlyph(target: number, kind: 'button' | 'axis'): string {
  if (kind === 'axis') return `<span class="cx-remap__stick">${target < 2 ? 'L' : 'R'}</span>`;
  const face = FACE[target];
  if (face) return btn(face);
  if (target >= 4 && target <= 7) return shoulder(['L1', 'R1', 'L2', 'R2'][target - 4]!);
  if (target >= 12) return dpad(target <= 13 ? 'v' : 'h');
  return `<span class="cx-remap__word">${esc(['', '', '', '', '', '', '', '', 'SELECT', 'START', 'L3', 'R3'][target] ?? '')}</span>`;
}

/**
 * LATER 380, "teach me your pad": a pad of another layout taught on this screen. Before the pass (the pad not taught),
 * what it is and how to begin -- any press on the pad begins it, as does Start; during it, the step (its glyph, its
 * name), what to do, the hold's bar, the steps as dots, and Next (a step that may be skipped) and Skip. LATER 2019 (R509
 * part B): Skip, on any step, leaves the whole pass (the old "Not now" and Skip are one action); Next passes one step.
 */
export function teachHtml(b: PadBinding, declined = false, now?: number): string {
  const t = b.teachState(now);
  if (!t) {
    return `<div class="cx-teach" data-key="teach" aria-live="polite">
        <div class="cx-teach__count">${ico('pad')}Another layout</div>
        <p class="cx-teach__ask">${esc(TEACH_LOCK_WORD)}</p>
        <p class="cx-teach__line">It does not use the standard layout, so its buttons are learnt here: hold each one the screen asks for until its ring fills. The menus need Cross, Circle, START, the d-pad and both sticks; the rest you may skip.</p>
        <p class="cx-teach__line cx-teach__go">${declined ? 'Choose Start to begin.' : 'Press any button on the controller to begin.'}</p>
        <div class="cx-teach__acts"><button type="button" class="cx-toggle" data-act="teachstart">Start</button></div>
      </div>`;
  }
  const s = TEACH_STEPS[t.step]!;
  const stop = `To stop, choose Skip, or leave the controller for ${TEACH_IDLE_MS_ADAPTATION / 1000} seconds.`;
  const line = t.waiting ? 'Let go of every button and stick…'
    : s.kind === 'axis' ? `Push the stick ${s.target % 2 === 0 ? 'right' : 'down'} and hold it until the ring fills. ${stop}`
      : t.required ? `Hold it until the ring fills. The menus need it. ${stop}`
        : 'Hold it until the ring fills, or tap Cross for the next one. Tap Circle to finish here.';
  return `<div class="cx-teach" data-key="teach" aria-live="polite">
        <div class="cx-teach__count">Step ${t.step + 1} of ${t.total}</div>
        <p class="cx-teach__ask"><span class="cx-teach__glyph">${stepGlyph(s.target, s.kind)}</span>${esc(s.kind === 'axis' ? s.name : `Hold ${s.name}`)}</p>
        <p class="cx-teach__line">${esc(line)}</p>
        <div class="cx-teach__bar" role="progressbar" aria-label="Hold" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(t.progress * 100)}"><span style="width:${Math.round(t.progress * 100)}%"></span></div>
        <ol class="cx-teach__dots" aria-hidden="true">${TEACH_STEPS.map((x, i) => `<li class="${i < t.step ? 'is-done' : i === t.step ? 'is-current' : ''} ${x.required ? 'is-required' : ''}"></li>`).join('')}</ol>
        <div class="cx-teach__acts">${t.required ? '' : '<button type="button" class="cx-toggle" data-act="teachnext">Next</button>'}<button type="button" class="cx-toggle" data-act="teachskip">Skip</button></div>
      </div>`;
}

export function remapHtml(s: ConsoleState, a: Adapters): string {
  const b = a.remap?.current() ?? null;
  if (!b) return '<section class="cx-screen" aria-label="Button mapping" data-key="remap"></section>';
  const lock = remapLock(b);
  const raw = b.raw;
  const teach = b.teachState();
  // The pad's line (the Readout's check): the pad chosen, or the Home Controller item's ask while none is.
  const drafting = b.drafting();                       // LATER 2019 half 2: not usable yet, its rows binding a draft
  const padLine = raw
    ? `<li class="cx-check ${lock || drafting ? 'is-wait' : ''}" data-remap-pad>${ico(lock || drafting ? 'alert' : 'check')}${esc(raw.id)}</li>`
    : `<li class="cx-check is-wait" data-remap-pad>${ico('pad')}Press any button on your controller</li>`;
  const live = new Set(b.down());
  const step = teach ? TEACH_STEPS[teach.step]! : null;
  const stickAt = step?.kind === 'axis' ? (step.target < 2 ? 10 : 11) : -1;
  // LATER 2019 half 2: a drafting row lights the button (or stick) it teaches, and its listen draws the hold's ring there.
  const draftStep = drafting ? draftStepOf(draftAction(b, s.rm.row)) : undefined;
  const lit = step ? (step.kind === 'button' ? step.target : stickAt) : draftStep ? stepKey(draftStep) : rowPhysical(b, s.rm.row);
  const held = b.holding();
  const ring = step && !teach!.waiting ? { at: lit, progress: teach!.progress } : held >= 0 ? { at: held, progress: b.holdProgress() }
    : draftStep && b.listening() >= 0 && b.released() ? { at: lit, progress: b.holdProgress() } : null;
  const draft = drafting ? b.draft() : null;
  const draftMarks = draft ? padTeachMarks({ step: -1, taught: TEACH_STEPS.map((x) => (x.kind === 'button' ? draft.buttons[x.target] : draft.axes[x.target]) != null) }) : null;
  // LATER 2019: an unrecognised pad whose pass was skipped gets the Button mapping list (its rows locked, the Teach row).
  const teaching = !!teach || (!!raw && b.teachable() && !b.usable() && !b.teachDeclined());
  const diagram = padDiagram({
    lit, down: live, ring,
    marks: teaching || lock || drafting ? null : padMarks(b),
    teach: teaching ? padTeachMarks(teach) : draftMarks,
    stickArrow: step?.kind === 'axis' ? { at: stickAt, dir: step.target % 2 === 0 ? 'right' : 'down' } : null,
    label: step ? `${PAD_ART.title}: ${step.name}` : `${PAD_ART.title}: ${b.actions()[remapActionOfRow(s.rm.row)]?.name ?? ''}`,
  });
  const [dzl, dzr] = b.deadZones().map((z) => Math.round(z * 100)) as [number, number];
  const def = defaultController();
  const defDz = Math.round(def.deadZone * 100);
  // STM.R1: the Stance mode (the browser's, never locked) -- the first row since STANCE-TOP (the owner, 2026-11-02: "move
  // stance mode to the top") -- then, in SEPARATE only, Crouch and Prone directly under it (SEP-ROWS, the owner,
  // 2026-11-11: "please open them directly under the special setting switch with a nice slide down or up animation";
  // STM.R1a: kept in the profile, hidden, in COMBINED), then the dead zone (DEAD-UP, the owner, 2026-11-03: "can we move
  // stick dead zone up below stance mode"), then the actions, then the extras from the mode's last own row.
  // SEP-ROWS: the two binds are one group (`sepGroupHtml`), drawn in both modes and only opened or folded, so the page's
  // in-place patch (`../morph`) keeps the element and its class change runs the slide (`../console.css` `.cx-remap__sep`).
  const mode = controllerStanceMode();
  const body = teaching
    ? teachHtml(b, s.rm.teachDeclined === true)
    : `<ul class="cx-list" role="list" aria-label="Bindings" data-scroll data-key="remap-rows">
        ${rollerRow(s, REMAP_STANCE_ROW, 'Stance mode', STANCE_MODE_WORDS[mode], mode !== 'pop', null)}
        ${sepGroupHtml(s, b, mode === 'separate', lock, live)}
        ${rollerRow(s, remapDeadRow(mode), PAD_DEAD_ZONE_LABELS.left, DEAD_VALUES[dzl] ?? `${dzl}%`, dzl !== defDz, lock)}
        ${rollerRow(s, remapDeadRightRow(mode), PAD_DEAD_ZONE_LABELS.right, DEAD_VALUES[dzr] ?? `${dzr}%`, dzr !== defDz, lock)}
        <li class="cx-remap__cols" aria-hidden="true" data-key="remap-cols"><span>${REMAP_COLUMN_WORDS[0]}</span><span>${REMAP_COLUMN_WORDS[1]}</span></li>
        ${b.actions().map((_, i) => actionRow(s, b, i, lock, live)).join('')}
        ${remapExtras(b).map((k, j, all) => `${k.startsWith('feature:') && !all[j - 1]?.startsWith('feature:') ? `<li class="cx-remap__group" aria-hidden="true" data-key="remap-features">${esc(REMAP_FEATURES_GROUP)}</li>` : ''}${extraRow(s, b, remapOwnRows(mode) + j, k)}`).join('')}
      </ul>`;
  return `<section class="cx-screen cx-remap" aria-label="Button mapping" data-key="remap">
    ${screenHead(`${ico('pad')}Settings · Controller`, 'Button mapping', 'Controller', `<ul class="cx-checks" aria-label="Controller">${padLine}</ul>`)}
    <div class="cx-screen__body cx-remap__body">
      <div class="cx-remap__side">
        <div class="cx-remap__pad">${diagram}</div>
        ${teaching ? '' : asideHtml(s, b, lock)}
      </div>
      ${body}
    </div>
  </section>`;
}
