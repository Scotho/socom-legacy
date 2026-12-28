import { pressurePad, PRESSURE_PAD_ID, type PressureDiagnostics, type PressureHidMode, type PressureLinkStatus } from '../../pressurePad';
import { pressureOnWindows, pressurePadKind } from '../../pressureDetect';
import { STANCE_FULL_PRESS_READING, type StanceMode } from '../../stanceButton';
import { STANCE_SPLIT_BOUNDS_ADAPTATION, controllerStanceMode, controllerStanceSplit } from '../../startupSettings';
import { StancePress } from '../../controllerInput';
import { GAME_FRAME_DT, GameFrameAccumulator } from '@s2u/scene';
import type { Adapters, ConsoleState } from '../state';
import { esc, ico } from '../icons';
import { screenHead } from './head';
import {
  PRESSURE_NOT_SXS_STEPS, PRESSURE_REFUSED_STEPS, PRESSURE_SILENT_STEPS, PRESSURE_SILENT_WINDOWS,
  PRESSURE_CONNECT_ABOUT, PRESSURE_CONNECT_NOTE, PRESSURE_SXS_FIX, PRESSURE_SXS_UNREADABLE_STEPS, PRESSURE_UNREADABLE_STEPS, pressureDiagLine, pressureStatusSub,
} from './remap';

/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- no original, nothing of the game): the "Pressure controller
 * setup" walkthrough (the owner, 2026-11-29: "as well as a full interactive walkthrough of these steps for a user
 * connecting a pressure sensitive controller. with links to dshidmini to download, and warning them when they're not in
 * sxs mode"). Eight steps, each with a plain instruction and a live check where the page can measure one -- ok, a
 * warning, or "can't tell" -- read from what the page sees: WebHID, the platform (`../../pressureDetect`
 * `pressureOnWindows`), the Gamepad API's list (`pressurePadKind`), the WebHID reader's state and mode
 * (`../../pressurePad`), its Triangle and R1 pressure, and the Stance mode.
 *
 * What it rests on (research 373, "Windows: the stock driver and DsHidMini SXS"): on Windows' stock driver a wired DS3
 * cannot be woken from a page (the owner's pad, 2026-11-28, err 87); under DsHidMini 3.28.0 in SXS mode WebHID opens it
 * and its feature report 0 carries the pressure (2026-11-29; Triangle measured, the other eleven assumed at SDL's
 * offsets). Other systems keep the native path, untested on hardware; Bluetooth (BthPS3) is untested.
 *
 * Nothing is sent to the pad but what `pressurePad.connect()` already sends; the links open in a new tab.
 */
export const DSHIDMINI_DOWNLOAD_URL = 'https://github.com/nefarius/DsHidMini/releases/latest';
export const DSHIDMINI_MODES_URL = 'https://docs.nefarius.at/projects/DsHidMini/v3/HID-Device-Modes-Explained/';
export const PRESSURE_SETUP_TITLE = 'Pressure controller setup';
export const PRESSURE_SETUP_DESC = 'Connect a DualShock 3 so Triangle reads light and firm presses.';
export const PRESSURE_SETUP_STEP_IDS = ['browser', 'system', 'cable', 'sxs', 'connect', 'mode', 'test', 'stance'] as const;
export type PressureSetupStepId = (typeof PRESSURE_SETUP_STEP_IDS)[number];
/** A step's live check: measured fine, a warning, or the page cannot tell. */
export type PressureSetupCheck = 'ok' | 'warn' | 'unknown';
export const PRESSURE_SETUP_CHECK_WORDS: Readonly<Record<PressureSetupCheck, string>> = { ok: 'Done', warn: 'Warning', unknown: 'Can\'t tell' };

export const PRESSURE_SETUP_XINPUT_WARN = 'Your controller looks like it is in XInput mode (DsHidMini\'s default): switch it to SXS.';
export const PRESSURE_SETUP_DS4_WARN = 'Your controller looks like it is in DS4Windows mode: switch it to SXS.';
export const PRESSURE_SETUP_NOT_SXS_WARN = 'Not in SXS mode: switch it to SXS.';
/**
 * LATER 2013 (ii): the Mode check's words while reports arrive but the button order is not known yet -- the normal pad is
 * read until one Triangle press settles it (B251, `../../controllerInput` `connectedPads`): no pressure yet. LATER 2018: firmly
 * (a light press cannot settle it); and only on a pad whose order is neither preset (SXS) nor saved before -- the one place
 * the press is still asked.
 */
export const PRESSURE_SETUP_ORDER_PENDING = 'Reports arrive, but pressure is not on yet: press Triangle firmly once to finish.';

/** What the walkthrough reads, at one draw. */
export interface PressureSetupEnv {
  /** WebHID is there (`navigator.hid`: Chrome or Edge on a computer). */
  hid: boolean;
  windows: boolean;
  /** The Gamepad API's pads' ids (the WebHID reader's own left out). */
  padIds: readonly string[];
  status: PressureLinkStatus;
  mode: PressureHidMode | null;
  /** Triangle's and R1's pressure, 0-1, from the reader's last frame; null with none. */
  triangle: number | null;
  r1: number | null;
  stance: StanceMode;
  /** The reader's copyable Diagnostics line (`./remap` `pressureDiagLine`), '' with no readout to give. */
  diag: string;
  /** OT.R177: the player's crouch / prone split (`../../startupSettings` `controllerStanceSplit`). */
  split: number;
  /** OT.R177: the last Triangle press decided by the player's split (`StancePress`), or null before one. */
  lastPress: 'light' | 'full' | null;
  /**
   * LATER 2013 (ii): the reader knows the pad's button order (`PressurePad.ordered`). Absent, it is read as known only at
   * 'pressure' (a partial press is read only once the order is known).
   */
  ordered?: boolean;
  /**
   * LATER 2013 R507 (3): Button mapping's pad has Prone bound (`../../padBinding` `PadBinding.prone`); null for a caller
   * without Button mapping's machine (live, the screen is pushed from Button mapping with it open, so `remap.current()` is
   * never null there, and a pad not read yet has the default profile's Prone, -1: false). Step 8's words only: in
   * SEPARATE the pressure is read on Prone's button while it is bound, and with Prone unbound Triangle keeps the
   * original's tap and hold (`../../controllerInput`, `triangleOff`; `../../stanceButton` `PAD_STANCE_SEPARATE`).
   */
  proneBound?: boolean | null;
  /**
   * LATER 2013, the last fold (review F1): Button mapping's pad is read by pressure (`../../padBinding`
   * `PadBinding.pressureCapable`: the very test `ControllerInput.poll` takes its pressure branch on); null without the
   * machine, then read as the reader's status at 'pressure'. Step 8's words only: a bound Prone's button is read light /
   * firm only so; else the reader's plain branch -- held = prone.
   */
  pressureCapable?: boolean | null;
}
export interface PressureSetupStep {
  id: PressureSetupStepId;
  title: string;
  check: PressureSetupCheck;
  /** The plain instruction, always. */
  line: string;
  /** The warning, when `check` is 'warn' ('' otherwise). */
  warn: string;
  /** Outside links (each opens in a new tab). */
  links: readonly { href: string; label: string }[];
}

/** The reader as the walkthrough reads it (`../../pressurePad` `PressurePad`'s read-only side). */
interface SetupReader {
  status(): PressureLinkStatus;
  mode(): PressureHidMode | null;
  /** The last fresh frame, read without marking it stale (`PressurePad.peek`). */
  peek(): { buttons: readonly { value: number }[] } | null;
  /** The last report's readout (`PressurePad.diagnostics`); absent on a reader that keeps none. */
  diagnostics?(): PressureDiagnostics | null;
  /** LATER 2013 (ii): the button order is known (`PressurePad.ordered`); absent on a reader that does not say. */
  ordered?(): boolean;
}
/** The walkthrough's env from the page: `nav` (WebHID, the platform), the Gamepad API's pads, the reader, the Stance mode. */
export function pressureSetupEnv(o: { nav: unknown; pads: readonly ({ id: string } | null)[]; reader: SetupReader; stance: StanceMode; split?: number; lastPress?: 'light' | 'full' | null; proneBound?: boolean | null; pressureCapable?: boolean | null }): PressureSetupEnv {
  const frame = o.reader.status() === 'none' ? null : o.reader.peek();
  const value = (i: number): number | null => (frame ? frame.buttons[i]?.value ?? 0 : null);
  return {
    hid: !!(o.nav as { hid?: unknown } | undefined)?.hid,
    windows: pressureOnWindows(o.nav),
    padIds: o.pads.filter((p): p is { id: string } => !!p && p.id !== PRESSURE_PAD_ID).map((p) => p.id),
    status: o.reader.status(),
    mode: o.reader.mode(),
    triangle: value(3),
    r1: value(5),
    stance: o.stance,
    diag: o.reader.diagnostics ? pressureDiagLine(o.reader.status(), o.reader.diagnostics(), o.reader.mode()) : '',
    split: o.split ?? controllerStanceSplit(),
    lastPress: o.lastPress ?? null,
    ordered: o.reader.ordered ? o.reader.ordered() : o.reader.status() === 'pressure',
    proneBound: o.proneBound ?? null,
    pressureCapable: o.pressureCapable ?? null,
  };
}

const CONNECTED: ReadonlySet<PressureLinkStatus> = new Set(['silent', 'reports', 'pressure', 'unreadable', 'refused']);

/** The eight steps' checks, lines and warnings for `e`. */
export function pressureSetupSteps(e: PressureSetupEnv): PressureSetupStep[] {
  const kinds = e.padIds.map((id) => pressurePadKind(id));
  const ds3 = kinds.includes('ds3');
  const connected = CONNECTED.has(e.status);
  const reading = connected && (e.status === 'reports' || e.status === 'pressure');
  // LATER 2013 (ii): reports arriving are not yet a pad read -- until the button order is known it is all zero.
  const ordered = e.ordered ?? e.status === 'pressure';
  const s = (id: PressureSetupStepId, title: string, check: PressureSetupCheck, line: string, warn = '', links: PressureSetupStep['links'] = []): PressureSetupStep =>
    ({ id, title, check, line, warn: check === 'warn' ? warn : '', links });

  const browser = s('browser', 'Browser', e.hid ? 'ok' : 'warn', 'Use Chrome or Edge on a computer: they can read a controller\'s pressure (WebHID).',
    'This browser cannot read pressure. Open this page in Chrome or Edge on a computer.');

  const system = e.windows
    ? s('system', 'System: Windows', e.mode === 'sxs' && connected ? 'ok' : 'unknown',
      'Windows needs DsHidMini, a free driver. Download it, install it as Administrator, and restart if the installer asks.', '',
      [{ href: DSHIDMINI_DOWNLOAD_URL, label: 'Download DsHidMini' }, { href: DSHIDMINI_MODES_URL, label: 'DsHidMini\'s modes explained' }])
    : s('system', 'System', 'unknown', 'No driver needed on this system: plug the controller in by USB. Untested on this system.');

  const cable = s('cable', 'Cable', e.status === 'pressure' ? 'ok' : 'unknown',
    'Plug the DualShock 3 in with a USB cable. Bluetooth (BthPS3) is untested: it may work, but USB is the way we know.');

  const sxsLine = `Open "DsHidMini Control", select the controller, set HID Device Mode to SXS, choose Apply, and restart Windows if it asks.`;
  // Review F1: a DS3 on Windows' stock HidUsb driver lists as 054c:0268 as well (NOTES.md section 3), so the id alone
  // cannot tell SXS from no DsHidMini. Before Connect such a pad is "can't tell"; after it, the reader's mode decides:
  // sxs is done, native (the stock driver) or other is not SXS.
  const sxs = !e.windows
    ? s('sxs', 'SXS mode', 'unknown', 'Windows only: nothing to do on this system.')
    : connected && e.mode === 'sxs'
      ? s('sxs', 'SXS mode', 'ok', sxsLine)
    : connected && (e.mode === 'native' || e.mode === 'other')
      ? s('sxs', 'SXS mode', 'warn', sxsLine, `${PRESSURE_SETUP_NOT_SXS_WARN} ${PRESSURE_SXS_FIX}`)
    : ds3
      ? s('sxs', 'SXS mode', 'unknown', sxsLine)
      : kinds.includes('xinput')
        ? s('sxs', 'SXS mode', 'warn', sxsLine, PRESSURE_SETUP_XINPUT_WARN)
        : kinds.includes('ds4')
          ? s('sxs', 'SXS mode', 'warn', sxsLine, PRESSURE_SETUP_DS4_WARN)
          : s('sxs', 'SXS mode', 'unknown', `${sxsLine} No controller seen yet: press a button on it.`);

  const connect = s('connect', 'Connect', connected ? 'ok' : 'unknown',
    e.hid ? `Choose Connect, then pick the controller in the browser's list. Now: ${pressureStatusSub(e.status, ordered)}.` : 'Needs Chrome or Edge (step 1).');

  const modeWarn = e.mode === 'other' ? `${PRESSURE_SETUP_NOT_SXS_WARN} ${PRESSURE_SXS_FIX}`
    : e.status === 'silent' ? (e.windows ? PRESSURE_SILENT_WINDOWS : PRESSURE_SILENT_STEPS)
      : e.status === 'refused' ? PRESSURE_REFUSED_STEPS
        // Review F2: unreadable words by the mode -- under SXS the reports arrive but cannot be read (the line to copy).
        : e.status === 'unreadable' ? (e.mode === 'sxs' ? PRESSURE_SXS_UNREADABLE_STEPS : e.windows ? PRESSURE_NOT_SXS_STEPS : PRESSURE_UNREADABLE_STEPS) : '';
  // Review F2: "can read its pressure" only where no warning stands beside it. LATER 2013 (ii): and only once the button
  // order is known; before it the screen says what finishes it.
  const modeLine = !connected ? 'Connect first: the page then checks how the controller talks to it.'
    : modeWarn ? 'The page checks how the controller talks to it.'
    : reading && !ordered ? `${e.mode === 'sxs' ? 'SXS mode. ' : e.mode === 'native' ? 'Sony\'s own USB reports. ' : ''}${PRESSURE_SETUP_ORDER_PENDING}`
    : e.mode === 'sxs' ? 'SXS mode: this page can read its pressure.'
      : e.mode === 'native' ? 'Sony\'s own USB reports: this page can read its pressure.' : 'The page checks how the controller talks to it.';
  const mode = s('mode', 'Mode check', modeWarn ? 'warn' : reading && ordered ? 'ok' : 'unknown', modeLine, modeWarn);

  const test = s('test', 'Test', e.status === 'pressure' ? 'ok' : 'unknown',
    'Press Triangle lightly, then firmly: the bar should stop between the ends for a light press. R1 is shown too.');

  // What the stance does on this pad (LATER 2013 R507 (3), LATER 3598), as `../../controllerInput` `poll` reads it: both modes
  // take a pressure pad's light and firm press as the original does, off Prone's button in SEPARATE, else off the stance's
  // own. The lines name the buttons without pressure (`PRESSURE_BUTTONS`); this page does not know which one is bound.
  const pressured = e.pressureCapable ?? e.status === 'pressure';
  const stance = s('stance', 'Stance mode', 'ok',
    e.stance !== 'separate' ? (pressured ? 'COMBINED reads the pressure of your stance button (Triangle unless you moved it): light = crouch, firm = prone. Start, Select and the stick clicks give none: there, tap = crouch, hold = prone.'
      : 'COMBINED: tap your stance button (Triangle unless you moved it) = crouch, hold = prone. On a pressure controller, light = crouch and firm = prone.')
    : e.proneBound === true
      ? (pressured ? 'SEPARATE reads the pressure of Prone\'s button: light = crouch, firm = prone. Start, Select and the stick clicks give none: with Prone on one of them, pressing it = prone at once; with Crouch on it too, tap = crouch, hold = prone.'
        : 'This controller is not read by pressure, so Prone\'s button is on or off: pressing it = prone at once. With Crouch on the same button, tap = crouch, hold = prone.')
      : e.proneBound === false ? (pressured ? 'Prone is not mapped, so SEPARATE reads the pressure of your stance button (Triangle unless you moved it): light = crouch, firm = prone. Start, Select and the stick clicks give none: there, tap = crouch, hold = prone.'
        : 'Prone is not mapped, so your stance button (Triangle unless you moved it) keeps its tap and hold: tap = crouch, hold = prone.')
        : pressured ? 'SEPARATE reads the pressure of Prone\'s button, or of your stance button with Prone unmapped: light = crouch, firm = prone.'
          : 'SEPARATE: with Prone mapped, pressing its button = prone at once; unmapped, your stance button\'s tap = crouch, hold = prone.');

  return [browser, system, cable, sxs, connect, mode, test, stance];
}

/** The env the page sees now: `navigator`, its Gamepad API list, the page's one reader, the saved Stance mode, Prone bound. */
export function pressureSetupLive(nav: unknown = globalThis.navigator, proneBound: boolean | null = null, pressureCapable: boolean | null = null): PressureSetupEnv {
  const pads = (nav as { getGamepads?: () => readonly ({ id: string } | null)[] } | undefined)?.getGamepads?.() ?? [];
  return pressureSetupEnv({ nav, pads: [...pads], reader: pressurePad, stance: controllerStanceMode(), lastPress: readout.last, proneBound, pressureCapable });
}
/**
 * OT.R177: the readout's own `StancePress` (the game's rule, at the player's split), so the screen says what the last
 * Triangle press was. Review F4: stepped on the match's clock -- one step per game frame (`GAME_FRAME_DT`, 30 Hz) through
 * a `GameFrameAccumulator`, as `ControllerInput.pressSteps` steps the match's -- by `pressureSetupTick` (the console's
 * frame, `../grammar` `remapFrame`); the draw only reads it. A stale or cancelled frame (no fresh `peek`) is a cancelled
 * step, as `ControllerInput` gives `stanceCancelled`. Forgotten when the pad disconnects and when the screen is opened.
 */
const readout: { press: StancePress; frames: GameFrameAccumulator; at: number | null; last: 'light' | 'full' | null } =
  { press: new StancePress(), frames: new GameFrameAccumulator(), at: null, last: null };
/** Review F4: the readout forgotten (the screen opened, `../grammar` `openSetup`; the pad gone). */
export function resetPressureSetupReadout(): void {
  readout.press = new StancePress(); readout.frames = new GameFrameAccumulator(); readout.at = null; readout.last = null;
}
/** Review F4: one console frame of the readout at `now` (ms): the game frames since the last tick, each one step. */
export function pressureSetupTick(now: number): void {
  if (pressurePad.status() === 'none') { if (readout.last !== null || readout.at !== null) resetPressureSetupReadout(); return; }
  const dt = readout.at === null ? GAME_FRAME_DT : (now - readout.at) / 1000;
  readout.at = now;
  const frame = pressurePad.peek();
  for (let n = readout.frames.advance(dt); n > 0; n--) {
    if (!frame) { readout.press.step(0, true); continue; }
    readout.last = readout.press.step(frame.buttons[3]?.value ?? 0) ?? readout.last;
  }
}
/**
 * What the screen shows, as one key (the meters to the percent): the console redraws it on the frame it changes. Review
 * F3: the Diagnostics line carries the sticks' jittering bytes, so it keys the redraw only while the Mode step (which
 * shows it) is focused -- else an SXS pad's every report would redraw every step.
 */
export function pressureSetupKey(e: PressureSetupEnv, focused: number): string {
  const pct = (v: number | null): string => (v === null ? '-' : String(Math.round(v * 100)));
  return [e.hid, e.windows, e.padIds.join(','), e.status, e.ordered ?? '', e.mode ?? '', pct(e.triangle), pct(e.r1), e.stance, focused === PRESSURE_SETUP_STEP_IDS.indexOf('mode') ? e.diag : '', pct(e.split), e.lastPress ?? '', e.proneBound ?? '', e.pressureCapable ?? ''].join('|');
}
/** OT.R177: the split's stops in whole percents (5, 10 ... 95), from STANCE_SPLIT_BOUNDS_ADAPTATION: the slider's cells. */
export const STANCE_SPLIT_STOPS: readonly number[] = (() => {
  const { min, max, step } = STANCE_SPLIT_BOUNDS_ADAPTATION;
  const lo = Math.round(min * 100), hi = Math.round(max * 100), by = Math.round(step * 100);
  return Array.from({ length: (hi - lo) / by + 1 }, (_, i) => lo + i * by);
})();
/** OT.R177, the render fold: the Triangle meter's caption -- where the player's split cuts crouch from prone. */
export function splitCaption(split: number): string { const n = Math.round(split * 100); return `Crouch under ${n}% · Prone from ${n}%`; }
/** OT.R177: the split's words (the owner's: "keep the original line as how it worked on ps2 as a ref"). */
export const PRESSURE_SPLIT_LABEL = 'Crouch / prone split';
export const PRESSURE_SPLIT_PS2_MARK = 'PS2: 30%';
export const PRESSURE_SPLIT_RESET = 'Reset to PS2 (30%)';
export const PRESSURE_SPLIT_ABOUT = 'How firm a Triangle press must be to go prone: lighter presses crouch. The PS2 game splits at 30%. Left and Right move it 5% at a time; it is saved in this browser.';
export const PRESSURE_LAST_PRESS_WORDS: Readonly<Record<'light' | 'full' | 'none', string>> = { light: 'Last press: Crouch (light)', full: 'Last press: Prone (firm)', none: 'Last press: none yet' };
/** The Test step's row (Left / Right there move the split; Cross or Square resets it). */
export const PRESSURE_SETUP_TEST_ROW = PRESSURE_SETUP_STEP_IDS.indexOf('test');
/** The Connect step's row (Cross there is Connect). */
export const PRESSURE_SETUP_CONNECT_ROW = PRESSURE_SETUP_STEP_IDS.indexOf('connect');
/** The console's screen (`./frame`): the live env, the focused step. */
export function pressureSetupScreenHtml(s: ConsoleState, a?: Pick<Adapters, 'remap'>): string {
  const pad = a?.remap?.current();                                   // LATER 2013 R507 (3): Button mapping's pad, step 8's words
  return pressureSetupHtml(pressureSetupLive(globalThis.navigator, pad ? pad.prone() >= 0 : null, pad ? pad.pressureCapable() : null), s.ps.row);
}

/** A step's check mark: the console's tick, its alert, or a question mark, named for a reader. */
function checkHtml(c: PressureSetupCheck): string {
  const mark = c === 'ok' ? ico('check') : c === 'warn' ? ico('alert') : '<span class="cx-pss__q" aria-hidden="true">?</span>';
  return `<span class="cx-pss__check is-${c}" role="img" aria-label="${esc(PRESSURE_SETUP_CHECK_WORDS[c])}">${mark}</span>`;
}

/**
 * A pressure meter, 0-100 %: the light zone (above rest, under the stance reader's full press) and the firm point at
 * `STANCE_FULL_PRESS_READING` (`../../stanceButton`), marked.
 */
function meterHtml(label: string, v: number | null, split: number | null = null): string {
  const pct = Math.round(Math.max(0, Math.min(1, v ?? 0)) * 100);
  // OT.R177: the player's split line, and the original's fixed beside it (`STANCE_FULL_PRESS_READING`, "PS2: 30%").
  const firm = Math.round((split ?? STANCE_FULL_PRESS_READING) * 100);
  const ps2 = Math.round(STANCE_FULL_PRESS_READING * 100);
  // The render fold (the controller's Chrome check of 98b82d9419): no word floats on the track beside another -- the crouch
  // zone is a shading up to the player's line, the split's words a caption under the track, the PS2 label alone above it.
  return `<div class="cx-pss__meter ${split === null ? '' : 'has-split'}" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
            <span class="cx-pss__meter-name">${esc(label.replace(' pressure', ''))}</span>
            <span class="cx-pss__meter-track">${split === null ? '' : `<span class="cx-pss__mark is-light" style="left:0;width:${firm}%"></span>`}<span class="cx-pss__meter-fill" style="width:${pct}%"></span>${split === null ? '' : `
              <span class="cx-pss__mark is-firm" style="left:${firm}%"></span>
              <span class="cx-pss__mark is-ps2" style="left:${ps2}%">${esc(PRESSURE_SPLIT_PS2_MARK)}</span>`}</span>
            <span class="cx-pss__meter-value">${pct}%</span>${split === null ? '' : `
            <span class="cx-pss__meter-key">${esc(splitCaption(split))}</span>`}
          </div>`;
}

/**
 * OT.R177: the Test step's split -- a slider of 5% stops (a click on one sets it; the d-pad's Left / Right on the step),
 * the last press's readout by the player's split, and the reset to the original's 30%.
 */
function splitHtml(e: PressureSetupEnv): string {
  const { min, max } = STANCE_SPLIT_BOUNDS_ADAPTATION;
  const at = Math.round(e.split * 100), lo = Math.round(min * 100), hi = Math.round(max * 100);
  const stops = STANCE_SPLIT_STOPS
    .map((v) => `<button type="button" class="cx-pss__stop ${v <= at ? 'is-on' : ''} ${v === at ? 'is-at' : ''} ${v === Math.round(STANCE_FULL_PRESS_READING * 100) ? 'is-ps2' : ''}" data-act="pssplit" data-v="${v}" aria-label="${v}%" tabindex="-1"></button>`).join('');
  const last = PRESSURE_LAST_PRESS_WORDS[e.lastPress ?? 'none'];
  return `<div class="cx-pss__split" role="slider" aria-label="${esc(PRESSURE_SPLIT_LABEL)}" aria-valuemin="${lo}" aria-valuemax="${hi}" aria-valuenow="${at}" aria-valuetext="${at}%">
            <span class="cx-pss__split-name">${esc(PRESSURE_SPLIT_LABEL)}</span>
            <span class="cx-pss__split-track">${stops}</span>
            <span class="cx-pss__split-value">${at}%</span>
          </div>
          <p class="cx-pss__note">${esc(PRESSURE_SPLIT_ABOUT)}</p>
          <p class="cx-pss__lastpress" role="status">${esc(last)}</p>
          <p class="cx-pss__acts"><button type="button" class="cx-toggle" data-act="pssreset" ${at === Math.round(STANCE_FULL_PRESS_READING * 100) ? 'disabled' : ''}>${esc(PRESSURE_SPLIT_RESET)}</button></p>`;
}

/**
 * DS3-SXS UI (the owner, 2026-11-29 ~23:00Z: "polish the nested screen though, it only uses a bit of the left side of the
 * screen and text overflows and cramps. Make better use of the nested page for instructions"): the screen's whole width,
 * two panes. On the left a step rail -- each step's number, short title and check (`data-act="pssrow"`, a focus key each,
 * the focused one `is-focused`); the d-pad walks it and a click focuses a step. On the right the focused step's detail
 * (`data-step` its id): its title, its whole instruction, its warning, its links, the Connect action (`pssconnect`) with
 * the old Connect row's words, the Diagnostics readout once connected (Mode), and the meters (Test). The prose wraps (no
 * width or white-space of its own: `../console.css`'s block); below a narrow width the panes stack.
 */
export function pressureSetupHtml(e: PressureSetupEnv, focused: number): string {
  const steps = pressureSetupSteps(e);
  const at = Math.max(0, Math.min(focused, steps.length - 1));
  const rail = steps.map((st, i) => `<li><div class="cx-item cx-pss__railitem is-${st.check} ${i === at ? 'is-focused' : ''}" data-act="pssrow" data-i="${i}" data-fk="pss-${i}" role="tab" tabindex="-1" aria-selected="${i === at}" aria-label="${esc(`Step ${i + 1}: ${st.title}, ${PRESSURE_SETUP_CHECK_WORDS[st.check]}`)}">
          <span class="cx-pss__num">${i + 1}</span><span class="cx-pss__title">${esc(st.title)}</span>${checkHtml(st.check)}
        </div></li>`).join('');
  const st = steps[at]!;
  const connected = CONNECTED.has(e.status);
  const links = st.links.length
    ? `<p class="cx-pss__links">${st.links.map((l) => `<a class="cx-pss__link" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer">${ico('external')}${esc(l.label)}</a>`).join('')}</p>` : '';
  const connect = st.id === 'connect'
    ? `<p class="cx-pss__more">${esc(PRESSURE_CONNECT_ABOUT)}</p>${e.hid ? `<p class="cx-pss__acts"><button type="button" class="cx-toggle" data-act="pssconnect" ${e.status === 'connecting' || e.status === 'starting' ? 'disabled' : ''}>${connected ? 'Connect again' : 'Connect'}</button></p>` : ''}<p class="cx-pss__note">${esc(PRESSURE_CONNECT_NOTE)}</p>` : '';
  const meters = st.id === 'test' ? `<div class="cx-pss__meters">${meterHtml('Triangle pressure', e.triangle, e.split)}${meterHtml('R1 pressure', e.r1)}</div>${splitHtml(e)}` : '';
  const warn = st.warn ? `<p class="cx-pss__warn" role="status">${ico('alert')}<span>${esc(st.warn)}</span></p>` : '';
  // DS3-PRESSURE (f), DS3-SXS UI: the copyable Diagnostics readout, on the Mode step once connected (was the Connect row's aside).
  const diag = st.id === 'mode' && connected && e.diag ? `<p class="cx-pss__diagline"><code class="cx-pss__diag">${esc(e.diag)}</code></p>` : '';
  return `<section class="cx-screen cx-pss" aria-label="${esc(PRESSURE_SETUP_TITLE)}" data-key="pressure-setup">
    ${screenHead(`${ico('pad')}Settings · Controller`, PRESSURE_SETUP_TITLE, 'Controller', '', PRESSURE_SETUP_DESC)}
    <div class="cx-screen__body cx-pss__body">
      <ol class="cx-pss__rail" role="tablist" aria-label="Steps" aria-orientation="vertical" data-scroll data-key="pss-rail">${rail}</ol>
      <div class="cx-pss__detail is-${st.check}" data-step="${st.id}" data-key="pss-detail" role="tabpanel" aria-live="polite" data-scroll>
        <h2 class="cx-pss__head">${checkHtml(st.check)}<span>Step ${at + 1} of ${steps.length}: ${esc(st.title)}</span></h2>
        <p class="cx-pss__line">${esc(st.line)}</p>${warn}${diag}${links}${connect}${meters}
      </div>
    </div>
  </section>`;
}
