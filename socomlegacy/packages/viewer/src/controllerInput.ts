import { GAME_FRAME_DT, GameFrameAccumulator } from '@s2u/scene';
import { pressurePad, PRESSURE_PAD_ID, PRESSURE_PAD_INDEX } from './pressurePad';
import { PRESSURE_SEPARATE_TOAST, pressureDetector, pressurePadKind, recordPressureDefault, takePressureDefault } from './pressureDetect';
import { activePadMap, PAD_BUTTON, PAD_DEAD_ZONE, PAD_PRESS, padButtonLanes, type Input, type PadButton, type PadLike, type PadMap, type PadSource } from './gamepad';
import { knownLayout } from './padKnownLayouts';
import { padFamily } from './padFamily';
import { standardView, type PadLayout } from './padLayout';
import { STANCE_PRESS_ACTIVE_PLACEHOLDER, STANCE_PRESS_REARM_READING } from './stanceButton';
import { readOverlayButton } from './overlayButtonSetting';
import {
  applyPadBinds, bindHooks, EMPTY_PAD_BINDS, PAGE_FEATURES, PadExtrasState, padBindsKeyCodes, padBindsRecord, padExtrasKeyOf, parseFeatureBinds, profileKeys, storedFeatureRecord,
  parsePadBinds, physicalPressed, type FeatureBinds, type PadBinds, type PadExtrasContext,
} from './padExtras';
import { keyMatches } from './padExtras';
import {
  controllerStanceMode, controllerStanceSplit, defaultController, MENU_REQUIRED, PAD_BUTTON_NAMES, parseController, readPreference, savePreference,
  setControllerStanceMode, SETUP_KEY, STANCE_MODE_KEY,
  padZones,
} from './startupSettings';

/**
 * PAD-DS3 part 5 (reading, pending review; the key job's non-author re-read at r0004, 2026-11-23): the buttons whose
 * pressure the original feeds the grenade throw's power. The pressure read (r0004 `0x2c8040`, its one caller 0x59b948;
 * r0001 `FUN_002c6350` D:L166819-166835, called at D:L453481) picks the pad report's field by the button the control map
 * gives Fire (the map's byte `+0x14`, action 2): button 0xa (R1) -> field 0x1d, button 9 (X) -> field 0x1a, any other
 * button -> 0.0. The byte times `PRESSURE_SCALE` (1/255, r0004 0x64edd8 = 0x3b808081; r0001 `DAT_00650660`) is the
 * chase's target (`@s2u/scene` `stepThrowPower`). That `+0x14` is Fire's, that 0xa is R1 and 9 is X (the input-name
 * parser r0004 0x2c8360), that the pad update pairs field 0x1d with R1's digital bit and 0x1a with X's (0x2f8824-0x2f8898),
 * and the report's packing (the descriptor filler 0x1bdd58, the reader 0x1bda78) are re-read at r0004 by the fresh review
 * (keyjob-r1-throw-review.md, section (d), 2026-11-23); only the pad's own byte order (DualShock 2 / 3) rests outside
 * the disc. Still a reading, pending review: no capture (research 373, section 7).
 */
export const THROW_PRESSURE_BUTTONS_READING: readonly PadButton[] = ['R1', 'Cross'];
export const padKey = (pad: PadLike): string => `${pad.index}:${pad.id}`;
const profileKey = (pad: PadLike): string => `${SETUP_KEY}.pad.${JSON.stringify([pad.id, pad.mapping, pad.buttons.length, pad.axes.length])}`;
export const buttonDown = (b: { pressed: boolean; value: number }): boolean => b.pressed || b.value >= PAD_PRESS;
/** B251: the one browser-listed pad that names a DualShock 3 (054c:0268); with none, or two, nothing is guessed. */
function onlyDs3(pads: readonly PadLike[]): PadLike | null {
  const ds3 = pads.filter((p) => pressurePadKind(p.id) === 'ds3');
  return ds3.length === 1 ? ds3[0]! : null;
}
/**
 * The browser's connected pads, and the WebHID pressure pad beside them once it can be read. B251 (a browser adaptation,
 * nothing of the game): with no readable frame on this connection it is left out, so the normal pad is read as before
 * Connect; after a long stall it is left out only where the same pad is plainly there as a normal one (`onlyDs3`), else its
 * neutral stand-in stays, so a stall never hands control to another person's pad (`./pressurePad` `standsDown`).
 */
export function connectedPads(source: PadSource): PadLike[] {
  try {
    const pads = Array.from(source.getGamepads?.() ?? []).filter((p): p is PadLike => !!p?.connected);
    const pressure = pressurePad.read();
    if (!pressure || pads.some((p) => p.id === pressure.id && p.index === pressure.index)) return pads;
    const down = pressurePad.standsDown();
    return down === 'never' || (down === 'stalled' && onlyDs3(pads)) ? pads : [...pads, pressure];
  } catch { return []; }
}
/** The pressure pad's own key, as Connect stores it (`./padBinding`). */
export const PRESSURE_PAD_KEY = `${PRESSURE_PAD_INDEX}:${PRESSURE_PAD_ID}`;
/**
 * B251: the key read in place of a chosen pressure pad that is not in `pads` (`connectedPads`): the one DualShock 3's among
 * them, else 'auto'. Null where that is not the case: any other choice, or the pressure pad there. The choice stays stored,
 * so the page moves to the pressure pad by itself at its first readable frame.
 */
export function pressureFallback(wanted: string, pads: readonly PadLike[]): string | null {
  if (wanted !== PRESSURE_PAD_KEY || pads.some((p) => padKey(p) === wanted)) return null;
  const ds3 = onlyDs3(pads);
  return ds3 ? padKey(ds3) : 'auto';
}
/**
 * The browser's Pad dead zone (this browser) on one stick: a pure drift guard (PZG, finding 14; a browser adaptation).
 * Inside the zone the pair is zero; past it the pair is the pad's own, unchanged -- no floor, no rescale, the corners
 * kept. The zone rides on to the shaping (`./gamepad` `padStick`, the pad's `stickZone`) and its inverse (`padRaw`), so
 * the game reads the push itself, and the original's own per-axis zone stays the only one past it. At the default
 * (`PAD_DEAD_ZONE`) the pair is untouched, as before PZG: the 0.15 adapter guards the walk, and the menus' readers keep
 * their raw pair. Before PZG a zone off the default floored every push past it at 0.15 (0.15 + 0.85 (d - z) / (1 - z)).
 */
export function calibrateStick(x: number, y: number, zone: number): [number, number] {
  if (zone === PAD_DEAD_ZONE) return [x, y];
  return Math.hypot(x, y) <= zone ? [0, 0] : [x, y];
}

/**
 * SEP-SHOW (the owner, 2026-10-31, seat 5d: "Yes, with those defaults"; a browser adaptation, OT.R28): the standard
 * mapping's touchpad click on a PlayStation pad, the 18th button (W3C Gamepad, "Remapping"; `./padBinding`'s
 * `PLAYSTATION_NAMES` names it Touchpad) -- a button none of the default bindings names.
 */
export const TOUCHPAD_BUTTON = 17;
/** SEP-SHOW: the console's toast when entering SEPARATE gave Crouch the touchpad (`ControllerInput.bindTouchpadCrouch`). */
export const TOUCHPAD_CROUCH_TOAST = 'Crouch bound to Touchpad';
/** The pad has a touchpad's click: a Sony pad of the standard layout with more than 17 buttons (`PadBinding.touchpad`). */
export function padHasTouchpad(raw: PadLike | null): boolean {
  return raw?.mapping === 'standard' && padFamily(raw.id) === 'playstation' && raw.buttons.length > TOUCHPAD_BUTTON;
}

/**
 * LATER 3598: the buttons that give a pressure on a pressure pad, by their standard place: the four faces, the four
 * shoulders and the d-pad (the DualShock 2's and 3's twelve). SELECT, START, the stick clicks and what lies past them give
 * none, so a stance bound there keeps the timed tap and hold.
 */
export const PRESSURE_BUTTONS: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5, 6, 7, 12, 13, 14, 15]);

/** The logical buttons the menus need (`./startupSettings` `MENU_REQUIRED`, where the profile's load repairs them too). */
export { MENU_REQUIRED };

/**
 * The bindings dialog's answer to a conflict: the button pressed for `listening` already drives `occupied`. A swap gives
 * `occupied` the listening slot's old button; a replace leaves `occupied` unbound -- refused when `occupied` is a button
 * the menus need (Cross, Circle, START, the d-pad: `MENU_REQUIRED`), so a player can never bind themselves out of the menus.
 * The batch review's F2 (h59U9CLb's batch): a swap from a listening slot that is itself unbound would hand `occupied` that
 * -1 -- the same lock-out -- so it is refused for a menu button too. Pure; the caller binds the listening slot itself.
 */
export function resolveConflict(bindings: readonly number[], listening: number, occupied: number, resolution: 'swap' | 'replace'): { bindings: number[]; refused?: string } {
  const out = [...bindings];
  if (resolution === 'replace' && MENU_REQUIRED[occupied]) {
    return { bindings: out, refused: `${MENU_REQUIRED[occupied]} must stay bound: the menus need it. Swap instead, or cancel.` };
  }
  if (resolution === 'swap' && MENU_REQUIRED[occupied] && (out[listening] ?? -1) < 0) {
    return { bindings: out, refused: `${MENU_REQUIRED[occupied]} must stay bound: the menus need it, and this action has no button to give it. Cancel, or hold another button.` };
  }
  out[occupied] = resolution === 'swap' ? out[listening]! : -1;
  return { bindings: out };
}

/**
 * PS2P (the owner, 2026-11-01, via seat 5d: "Keep our separate logic"): one button's pressure read as the original reads
 * the stance button's -- `FUN_00594cf0` D:L453331-453428 (research 373 §1, research 180 §1.9; reading, pending review).
 * Armed only from an idle frame (D:L453332-453333: the pad record's press state `+7` at 0 -- MOVE-S6: not on the release
 * frame, `+7` = 3, but `STANCE_PRESS_REARM_READING` frames at rest after it); armed, the press's peak (`DAT_0066b410`) is followed and the press
 * is decided on the frame its pressure reaches `STANCE_FULL_PRESS_READING` (the full press, D:L453337-453341) or first
 * falls below its peak (D:L453343-453345) -- then the light press when the peak stayed under it (D:L453351), else the
 * full (D:L453380); decided, it is disarmed until the button rests again (D:L453347-453349) and the peak cleared
 * (D:L453428). It decides nothing of the stance: the light press is the Crouch bind's one-frame press and the full the
 * Prone bind's (`ControllerInput.poll`), and B193's lanes take them as they take two buttons' (`./matchLanes`).
 * A cancelled frame (the WebHID reader's stall, the overlay's synthetic neutral: `stanceCancelled`) is no release: the
 * press under way is dropped undecided and the next waits for a rest (a browser adaptation, research 373 §2).
 * One `step` is one game frame (`ControllerInput.pressClock`).
 * OT.R177 (a labelled departure): the full press's pressure is the player's split (`../startupSettings`
 * `controllerStanceSplit`, read at each step), which defaults to the original's `STANCE_FULL_PRESS_READING`; nothing
 * else of the press changes. `split` is injected by the tests and the setup screen's readout.
 */
export class StancePress {
  constructor(private readonly split: () => number = controllerStanceSplit) {}
  private armed = false;
  private peak = 0;
  /** The game frames at rest in a row -- the pad's own history (`+7`), kept through `reset`; at rest before the first. */
  private rest = Infinity;
  step(pressure: number, cancelled = false): 'light' | 'full' | null {
    const v = Number.isFinite(pressure) ? Math.max(0, Math.min(1, pressure)) : 0;
    if (cancelled) { this.reset(); return null; }
    this.rest = v <= STANCE_PRESS_ACTIVE_PLACEHOLDER ? this.rest + 1 : 0;
    // `+7` reads 0 on a frame at rest after the release frame (3): the release frame is the first at rest.
    if (!this.armed) { this.armed = this.rest > STANCE_PRESS_REARM_READING; return null; }
    const full = this.split();
    let decided = false;
    if (v > this.peak) { this.peak = v; decided = v >= full; }
    else if (v < this.peak) decided = true;
    if (!decided) return null;
    const press = this.peak < full ? 'light' : 'full';
    this.reset();
    return press;
  }
  reset(): void { this.armed = false; this.peak = 0; }
  /** LATER 3598: a press under way dropped undecided, as its rule is another's now; at rest nothing changes. */
  dropPress(): void { if (this.peak > 0) this.reset(); }
}

/**
 * PS2P (the owner, 2026-11-01: "default to the new separate mode we have with the two states bound"), at the front end's
 * console frame only (`ConsoleController.remapFrame`, never the overlay's over a match): a pending default
 * (`./pressureDetect` `recordPressureDefault`) is applied when no Stance mode is stored then -- SEPARATE set, Prone cloned
 * from Triangle and Crouch put on the same button under that pad's profile -- and its line answered, once; a mode stored
 * since is kept and the default dropped. 5d's fold (2026-11-01): the line says what is bound -- the two-states line only
 * when `bindPressureCrouch` bound them; where it declined (a Crouch the profile already holds), the profile's real binds.
 * A browser adaptation (OT.R28).
 */
export function applyPressureDefault(): string | null {
  const pad = takePressureDefault();
  if (!pad || readPreference(STANCE_MODE_KEY) !== null) return null;
  const input = new ControllerInput();
  input.waitForRest = false;
  input.select(padKey(pad));
  input.poll({ getGamepads: () => [pad] });
  setControllerStanceMode('separate');
  input.cloneTriangleToProne();
  if (input.bindPressureCrouch()) return PRESSURE_SEPARATE_TOAST;
  const name = (b: number): string => (b === TOUCHPAD_BUTTON ? 'Touchpad' : PAD_BUTTON_NAMES[b] ?? `Button ${b + 1}`);
  const { prone, crouch } = input.config;
  return `Pressure controller: SEPARATE on; Prone ${prone >= 0 ? `on ${name(prone)}` : 'unbound'}, Crouch ${crouch >= 0 ? `on ${name(crouch)}` : 'unbound'}`;
}

/**
 * BIND-COLUMN, OT.R169 (the owner, 2026-11-29, seat redotcom-53: "Allow keyboard binds to all buttons now as well", then "I
 * was hoping to let people be able to bind things like scoreboard to tab or change weapon fire rate to a keybind if they
 * wanted as convenience, not fully allow this"; product track, a browser adaptation): **the bound-key reader**, in every
 * build. It holds which keys are down of those some binds name (`want`: Button mapping's slots, `../padExtras`
 * `PadBinds`) and the unbind hold's Escape and Backspace -- nothing else is kept -- and the match's reader asks it of a
 * bound key only while a controller is read (`ControllerInput.applyExtras`; `../padExtras` `applyPadBinds`), so a
 * keyboard alone never plays a match, online or offline. No key drives a stick; no mouse button is bindable. A key in a
 * text field (an input, a text area, an editable element) is not held. The round's /w text line (OT.R48) stops the keys it
 * types on the window, before this document's capture sees them; it types only the keys its USB map reads, so Tab, the
 * arrows, the F-keys and the modifiers still reach this reader -- the match's reader feeds no bound key at all while the
 * player types in the line (`ControllerInput.roundLine`, `typing`; the review fold's B2, the re-review's R1). A keydown that is a page feature's chord (Ctrl, Alt or Meta held:
 * Streamer mode's Ctrl+Shift+S) is the feature's, not held for a game slot (N4). A slot's key listen on Button mapping (`capture`, set by
 * `../padBinding` `PadBinding`) takes the key first and stops it there. The development keymap (`./keyboardTesting`
 * `KEYBOARD_SITES`) stays under its literal gate: this reader is not one of its sites and ships no default key.
 */
export const BOUND_KEYS_MARKER = 's2u-bound-keys';
const editableTarget = (t: EventTarget | null): boolean => {
  const el = t as { tagName?: string; isContentEditable?: boolean } | null;
  return !!el && (el.isContentEditable === true || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
};
export class BoundKeyReader {
  /**
   * The keys held, each with the document it was pressed in and whether that document had the focus. A key let go out
   * of this document's sight sends no keyup here, and the reader keeps no listener on the window (round 3, the
   * controller's ruling: `test/xboxExchangeRelease.test.ts`, no listener outlives a match; R302 keeps it so), so:
   * - the document hidden (Ctrl+Tab, minimised): ITS held keys are let go at its `visibilitychange` to hidden, at the
   *   event itself (round 5, P3b: another document's stay);
   * - the focus away while the page stays visible -- another window (alt-tab), or a child frame of this document (the
   *   overlay's iframe, `./modern/overlay`: `hasFocus()` stays true while a child frame has the focus, and a key let go
   *   there sends its keyup to the frame; round 6) -- a held key whose document had the focus (at its press or at any
   *   sweep since) and has it no more is dropped at the next SWEEP. The reader sweeps on its own loop while any key is
   *   held (round 5; never on its consumers' reads, which skip: the /w line's typing, no controller read, no match),
   *   every `BOUND_KEY_SWEEP_MS_ADAPTATION` on a TIMER (round 6: WebKit stops requestAnimationFrame in a visible,
   *   unfocused window; browsers throttle timers there, they do not stop them), and stops itself when nothing is held;
   *   `isDown` sweeps first too. A key really held across a move into a child frame needs pressing again (fail-safe).
   * The residual, named (LATER, R302): a key let go elsewhere AND the focus back inside one sweep interval -- 50 ms, or
   * as long as the browser throttles an unfocused window's timers -- stays held until it is pressed and let go again.
   * Only a window `blur` listener would close it; the owner's question if ever asked.
   * Each key alone: a later press elsewhere keeps no earlier key; a repeat keeps its press's focus; a keydown with no
   * document is not held (nothing could drop it).
   */
  private readonly held = new Map<string, { doc: Document | null; focused: boolean }>();
  private readonly wanted = new Set<string>(['Escape', 'Backspace']);
  private readonly docs = new WeakSet<object>();
  private readonly frame: (cb: () => void) => unknown;
  private looping = false;
  /** `frame`: the loop's scheduler (tests); by default a timer, every `BOUND_KEY_SWEEP_MS_ADAPTATION` (round 6). */
  constructor(o: { frame?: (cb: () => void) => unknown } = {}) {
    this.frame = o.frame ?? ((cb) => setTimeout(cb, BOUND_KEY_SWEEP_MS_ADAPTATION));
  }
  /** A slot's key listen (Button mapping): sees each key first; answers whether it took it (then it goes no further). */
  capture: ((e: KeyboardEvent) => boolean) | null = null;
  /** The codes some binds name: only these are kept down. */
  want(codes: Iterable<string>): void { for (const c of codes) this.wanted.add(c); }
  isDown(code: string): boolean {
    this.sweep();
    return this.held.has(code);
  }
  clear(): void { this.held.clear(); }
  /**
   * Each held key: its document's own focus gone -> dropped if it had it; there -> marked (round 5, P3a). A document
   * whose `hasFocus` throws or is missing counts as away (round 6).
   */
  private sweep(): void {
    for (const [c, k] of this.held) {
      if (ownFocus(k.doc)) k.focused = true;
      else if (k.focused || !k.doc) this.held.delete(c);
    }
  }
  /**
   * Round 5: the reader's own loop, one sweep a tick of its scheduler (round 6: a timer), while anything is held; stops
   * itself when nothing is. A throw in the sweep or in the scheduler ends the loop cleanly (`looping` cleared), so the
   * next press starts it again (round 6's fold, Codex cx-bindcol-fix6).
   */
  private loop(): void {
    if (this.looping || this.held.size === 0) return;
    this.looping = true;
    const schedule = (): void => {
      try { this.frame(step); } catch (e) { this.looping = false; throw e; }
    };
    const step = (): void => {
      try { this.sweep(); } finally {
        if (this.held.size === 0) this.looping = false;
        else schedule();
      }
    };
    schedule();
  }
  /** Listens on `doc` (once a document), in the capture phase. */
  attach(doc: Document): void {
    if (this.docs.has(doc)) return;
    this.docs.add(doc);
    (globalThis as { __s2uBoundKeys?: string }).__s2uBoundKeys = BOUND_KEYS_MARKER;   // OT.R169: the reader ships (its marker present)
    doc.addEventListener('keydown', this.onDown, true);   // OT.R169: a bound key held, or a slot's listen
    doc.addEventListener('keyup', this.onUp, true);       // OT.R169: its release
    doc.addEventListener('visibilitychange', this.onVisibility);   // round 4: the page hidden, its keys let go (round 5: its own)
  }
  readonly onDown = (ev: Event): void => {
    const e = ev as KeyboardEvent;
    if (typeof e.code !== 'string' || e.isComposing) return;
    if (this.capture?.(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (editableTarget(e.target) || !this.wanted.has(e.code)) return;
    if ((e.ctrlKey || e.altKey || e.metaKey) && featureChord(e)) return;   // N4: the chord is the feature's
    const doc = (ev.currentTarget as Document | null) ?? null;   // the document the key was pressed in
    if (!doc) return;                                              // round 6: no document, nothing could drop it
    const now = ownFocus(doc);
    const old = this.held.get(e.code);
    this.held.set(e.code, { doc, focused: (old?.doc === doc && old.focused) || now });   // round 5, P3a: a repeat keeps its press's focus
    this.loop();
  };
  readonly onUp = (ev: Event): void => { this.held.delete((ev as KeyboardEvent).code); };
  /** The page hidden: its own document's held keys let go (round 5, P3b: another document's stay). */
  readonly onVisibility = (ev: Event): void => {
    const doc = ev.currentTarget as Document | null;
    if (doc?.visibilityState !== 'hidden') return;
    for (const [c, k] of this.held) if (k.doc === doc) this.held.delete(c);
  };
}
/** The page's one reader. */
export const boundKeys = new BoundKeyReader();

/**
 * BIND-COLUMN round 6 (a browser adaptation, OT.R169; no original): the bound-key reader's sweep interval while a key is
 * held -- how soon a key let go out of the page's sight (another window, a child frame) is dropped. Chosen: short, so
 * the named residual (a release elsewhere and the return inside one interval, longer where a browser throttles an
 * unfocused window's timers; `BoundKeyReader`) stays small, and long enough to cost nothing.
 */
export const BOUND_KEY_SWEEP_MS_ADAPTATION = 50;

/** `doc` has the focus itself: `hasFocus()` and not in a child frame (round 6); a throw or no `hasFocus`, no. */
function ownFocus(doc: Document | null): boolean {
  if (!doc) return false;
  try {
    if (typeof doc.hasFocus !== 'function' || !doc.hasFocus()) return false;
    const tag = (doc as { activeElement?: { tagName?: string } | null }).activeElement?.tagName;
    return tag !== 'IFRAME' && tag !== 'FRAME';
  } catch { return false; }
}

/** N4: `e` is a page feature's key bind with Ctrl, Alt or Meta (`./streamerMode` acts on it). */
function featureChord(e: KeyboardEvent): boolean {
  const f = parseFeatureBinds(storedFeatureRecord());
  return PAGE_FEATURES.some(({ id }) => f[id].some((t) => t?.kind === 'key' && (t.ctrl || t.alt || t.meta) && keyMatches(t, e)));
}
/** The round's /w line as the match's reader reads it (`./roundTextLine` `RoundTextLine`: its open state and its text). */
export interface RoundLineState { readonly open: boolean; readonly text: string }

/** A logical button's lanes in the active map (`./gamepad` `padButtonLanes`): what its slots hold. */
const lanesOfRow = (row: number): readonly string[] => padButtonLanes(row);

/** BIND-COLUMN: the words a not-carried extra is listed in (h59U9CLb's actions, as its rows named them). */
export const NOT_CARRIED_ACTION_WORDS: Readonly<Record<string, string>> = {
  jump: 'Jump', fire: 'Fire', fireMode: 'Fire mode', reload: 'Reload', swap1: 'Weapon swap 1', swap2: 'Weapon swap 2',
  inventory: 'Item menu', scoreboard: 'Scoreboard', stance: 'Stance (a press)', crouch: 'Crouch', prone: 'Prone',
};
/** The migration's one toast: each extra not carried into the second column, kept in this browser. */
export function notCarriedWords(entries: readonly unknown[]): string {
  const name = (b: unknown): string => (typeof b === 'number' ? PAD_BUTTON_NAMES[b] ?? `Button ${b + 1}` : '?');
  const one = (e: unknown): string => {
    const x = (e ?? {}) as { modifier?: unknown; button?: unknown; action?: unknown };
    const words = typeof x.action === 'string' ? NOT_CARRIED_ACTION_WORDS[x.action] : undefined;
    if (!words || typeof x.button !== 'number') return 'an unreadable extra bind';
    return `${x.modifier !== undefined ? `${name(x.modifier)} + ` : ''}${name(x.button)}: ${words}`;
  };
  return `Extra binds not carried into the second column (kept in this browser): ${entries.map(one).join(', ')}.`;
}
const notices: string[] = [];
/** The migration's toast, once (the console says it, `./console/grammar` `remapFrame`); null when none is waiting. */
export function takeBindsNotice(): string | null { return notices.shift() ?? null; }
/** Every key code `b` names. */
const bindCodes = (b: PadBinds, f: FeatureBinds): string[] => [
  ...[...b.second, ...b.primaryKeys].flatMap((t) => (t?.kind === 'key' ? [t.code] : [])),
  ...PAGE_FEATURES.flatMap(({ id }) => f[id].flatMap((t) => (t?.kind === 'key' ? [t.code] : []))),
];

/**
 * How long the pad in use lies idle before another pad's press takes over on Automatic (milliseconds; a browser adaptation,
 * the original has one pad a port): one controller that shows as two pads changes its copies a read or so apart, and must
 * not hand the page to and fro.
 */
export const PAD_TAKEOVER_IDLE_MS_ADAPTATION = 500;
/**
 * How long that press stands, the pad in use still at rest, before it takes over (milliseconds; the same adaptation): after
 * a rest either copy of the one controller may show the press first, the other a read or two behind it.
 */
export const PAD_TAKEOVER_STAND_MS_ADAPTATION = 60;

export class ControllerInput {
  config = defaultController();
  /** The crouch shortcut takes its button from the pad (the match); the menus keep it (L2 is the disc's scroll-down). */
  releaseCrouch = true;
  /** A pad read only once every button and stick has been at rest (the menus: the setup page's START held is no fresh
   *  press); false for the match, whose state start flushes the pad instead (research 116 R116.13, `FUN_002d9e00`: a
   *  button held through it is held, not pressed; `./padFlush`), and where a pad connected mid-match is a press. */
  waitForRest = true;
  selection = 'auto';
  /** Two taught pads of one model are connected: which of them the saved layout is for is not known. */
  private ambiguous = false;
  raw: PadLike | null = null;
  /** The chosen pad as the standard layout (LATER 380: a pad of another layout through its taught layout); null when it
   *  cannot be read so -- none chosen, or one of another layout not taught. Its buttons are physical, before the bindings. */
  view: PadLike | null = null;
  devices: PadLike[] = [];
  /** The profile's Crouch bind held this frame (`config.crouch`, -1 unbound); in SEPARATE only (STM.R1a). */
  crouch = false;
  /** PP-5: the profile's Prone bind held this frame (`config.prone`, -1 unbound); in SEPARATE only (STM.R1a). */
  prone = false;
  /** PS2P, LATER 3598: the stance's own button's pressure on a pressure-capable pad (`StancePress`), in both stance modes. */
  private readonly press = new StancePress();
  /**
   * LATER 3598 (the owner, 2026-12-24: "By default it must play exactly like the original in both stance modes"): the
   * stance's button is read by its pressure -- the match then runs the original's stance machine, whichever mode is set
   * (`GamePad.stanceMode`). Decided at rest and at a press's first frame, never inside a press.
   */
  stanceByPressure = false;
  /** The stance's button was down at the last read; and the pads whose button gave a value between off and full. */
  private stanceWasDown = false;
  private readonly gavePressure = new Set<string>();
  /** OT.R107's fold: the polls read, the poll the Prone button went down on (its raw value, this poll's: null at rest),
   *  and the menu's take of Triangle -- the poll it began on and the last poll it was told (`cancelStancePress`). */
  private polls = 0;
  private proneDownAt: number | null = null;
  private takeFrom = -1;
  private takeAt = -2;
  /**
   * MOVE-S6: the clock (ms) the stance press is stepped by -- once a 30 Hz game frame (`GAME_FRAME_DT`), as the original
   * reads the pad record (`FUN_00594cf0` runs once a game frame); the match's page sets `performance.now`. Null: each
   * poll is one game frame (a caller stepping its own frames).
   */
  pressClock: (() => number) | null = null;
  private readonly pressFrames = new GameFrameAccumulator();
  private pressAt: number | null = null;
  private identity = '';
  private neutral = true;
  private focused = true;
  private profile = '';
  /** The profile's stored text the config was read from (or last saved): a change to it is read again (OBF-12). */
  private stored: string | null = null;
  /**
   * BIND-COLUMN (a browser adaptation, OT.R169): the profile's binds (`./padExtras` `PadBinds`: each logical button's
   * second slot, a key in either slot), h59U9CLb's extras migrated into them at the first read and written back;
   * empty with nothing stored. Read again whenever what is stored under `padExtrasKeyOf(profile)` changes.
   */
  binds: PadBinds = EMPTY_PAD_BINDS;
  private bindsRead: string | null | undefined = undefined;
  private readonly extrasState = new PadExtrasState();
  /** The physical buttons this frame's standard read saw (before the bindings), for the binds; null with none read. */
  private extrasPressed: boolean[] | null = null;
  /** BIND-COLUMN: the page features' binds (`FEATURE_BINDS_KEY`), read again on a change; their pad triggers' state. */
  private features: FeatureBinds = parseFeatureBinds(null);
  private featuresRead: string | null | undefined = undefined;
  /** SF-2: the key codes the profile's binds hold (`padBindsKeyCodes`), read with them. */
  private keyCodes: readonly string[] = [];
  private featureLast: readonly boolean[] = [];
  private featureFresh = true;
  private readonly featureOn = new Set<string>();

  /** Browser adaptation. Match-only HUD controls run on the standard physical layout, before every profile bind. */
  editorActive?: () => boolean;
  editorPad?: (pad: PadLike | null) => void;
  historyTriggers?: (pad: PadLike, moved: boolean) => boolean;
  private readonly withheld = new Set<number>();
  private editing = false;

  private hudPad(pad: PadLike, moved: boolean): PadLike {
    // An overlay's neutral sample is not evidence of physical release.
    if (pad.stanceCancelled) return pad;
    if (this.editing) this.editorPad?.(pad.mapping === 'standard' ? pad : null);
    const reading = !this.editing && pad.mapping === 'standard'
      && this.historyTriggers?.(pad, moved);
    if (!this.editing && !reading && !this.withheld.size) return pad;
    const buttons = pad.buttons.map((b, i) => {
      // Mask even partial pressure during capture. Afterwards a noisy trigger can be up without reading zero.
      const taken = this.editing || (reading && (i === PAD_BUTTON.L2 || i === PAD_BUTTON.R2));
      if (!buttonDown(b)) this.withheld.delete(i);
      else if (taken) this.withheld.add(i);
      return taken || this.withheld.has(i) ? { pressed: false, value: 0 } : b;
    });
    // Native Gamepad fields can be prototype getters.
    return {
      ...pad, id: pad.id, index: pad.index, connected: pad.connected, mapping: pad.mapping,
      axes: this.editing ? pad.axes.map(() => 0) : pad.axes, buttons,
      stanceCancelled: this.editing || pad.stanceCancelled,
    };
  }

  constructor() { if (typeof document !== 'undefined') boundKeys.attach(document); }

  /**
   * BIND-COLUMN, the re-review's R1: the round's /w line the match mounted (`./matchMount`, one wiring line), or null. The
   * player types in it -- no bound key then feeds a lane (`typing`) while it is open; the pad's slots still act, but for
   * L2 and R2, which scroll the delivered chat and do not reach play while the line is open (HQ7, a browser adaptation:
   * `historyTriggers` from `./hudHistoryInput`, masked in `hudPad`). Accepted as built by the main controller's ruling,
   * 2026-12-16, for the owner to overturn if he wishes (plan 2026-12-14-hud-qol, Log): the line is the original's
   * USB-keyboard line (OT.R48, `./roundLineKeys`), but its open state and its openers are a browser adaptation, so while
   * it is open the triggers serve it, and with it closed the game's own reading of the pad is unchanged. Whether the
   * original's pad acts while its keyboard line holds text has not been read. Since LATER 2020 (MISSION OT.R192) the
   * keyboard's line is closed in every build until its bound keys open it (its page binds, `./roundTextLine`
   * `ROUND_CHAT_BOUND_OPENERS_ADAPTATION`; a development build's tilde or ENTER as well) -- the release line is no longer
   * "always open". Which reading applies is taken once, as it is handed over: a line is made closed, so one that reads
   * open then is a line with no open state, typing while it holds text (`RoundTextLine.open`'s first branch).
   */
  set roundLine(l: RoundLineState | null) { this.line = l; this.lineOpensByKey = !!l && !l.open; }
  get roundLine(): RoundLineState | null { return this.line; }
  private line: RoundLineState | null = null;
  private lineOpensByKey = false;
  /** R1: the player is typing in the round's /w line now. */
  typing(): boolean {
    const l = this.line;
    if (!l) return false;
    return this.lineOpensByKey ? l.open : l.text !== '';
  }

  select(key: string): void { this.selection = key; this.identity = ''; this.reset(); }
  reset(): void { this.neutral = true; this.crouch = false; this.prone = false; this.press.reset(); this.extrasState.reset(); this.featureFresh = true; this.featureOn.clear(); }
  /** MOVE-S6: the game frames the stance press steps this poll (`pressClock`; without one, one). */
  private pressSteps(): number {
    if (!this.pressClock) return 1;
    const now = this.pressClock(), dt = this.pressAt === null ? GAME_FRAME_DT : (now - this.pressAt) / 1000;
    this.pressAt = now;
    return this.pressFrames.advance(dt);
  }
  /** h59U9CLb: the binds' modifier state reset alone -- the match's flush (`./padFlush`), where a held button is held. */
  flushExtras(): void { this.extrasState.reset(); this.featureFresh = true; this.featureOn.clear(); }
  /**
   * OT.R107's fold: the stance button's press under way (`StancePress`) dropped undecided, the next armed only after the
   * button's rest -- a press a menu took as Triangle is no light or full press after the menu has gone. Called by the
   * pages on each frame a menu holds the pad's Triangle (`./main`, `./matchMount`: the pad's `stance` the game did not get).
   * The fold's re-review: decided off this poll's raw value of the Prone button, never the stepped rest (a poll at 60 Hz
   * or more can step no 30 Hz game frame), and only for a press as old as the take -- the press the menu took. A press
   * begun while the take was already under way (Triangle's own button held past a menu's close) is no menu's; at rest
   * nothing is dropped, so a press that starts on the next poll arms as any. Dropped, the press cannot arm again before the
   * button has stepped at rest (`StancePress`: armed only after `STANCE_PRESS_REARM_READING` frames at rest).
   */
  cancelStancePress(): boolean {
    if (this.takeAt !== this.polls && this.takeAt !== this.polls - 1) this.takeFrom = this.polls;
    this.takeAt = this.polls;
    // LATER 3598: true when the press under way is the menu's -- one decided on this very poll is the page's to drop.
    const taken = this.proneDownAt !== null && this.proneDownAt <= this.takeFrom;
    if (taken) this.press.reset();
    return taken;
  }
  /**
   * BIND-COLUMN (h59U9CLb's place): this frame's `input` with the profile's binds ORed in (`./padExtras` `applyPadBinds`),
   * off the physical buttons the last `poll` read and the bound keys held (`boundKeys`); `menuOpen` -- or the overlay's
   * untouched pad (`../modern/overlay`: `stanceCancelled`) -- untouched. While the player types in the round's /w line no
   * bound key feeds a lane (`typing`; the pad's slots still act, but for L2 and R2, which scroll the delivered chat and do
   * not reach play while the line is open: `hudPad`, HQ7). **With no standard pad read, `input` itself, keys
   * and all (OT.R169: a keyboard alone never plays a match).** The page features' pad triggers fire here, once a press.
   */
  applyExtras(input: Input, menuOpen: boolean): Input {
    const blocked = menuOpen || this.editing || this.raw?.stanceCancelled === true;
    this.featureStep(blocked);
    const typing = this.typing();
    return applyPadBinds(this.binds, input, this.extrasPressed, (c) => !typing && boundKeys.isDown(c), this.extrasState, blocked, lanesOfRow, this.extrasContext());
  }
  /**
   * BIND-COLUMN: a page feature's pad trigger (a button, or a combo: its button pressed under its modifier) fires the
   * feature once a press (`../padExtras` `bindHooks.runFeature`, `./streamerMode`), in a match only, never under a menu,
   * nor for a button held through a reset; the button keeps its own action. The overlay's opening button is none.
   */
  private featureStep(blocked: boolean): void {
    const pressed = this.extrasPressed;
    if (!pressed || blocked) { this.featureFresh = true; this.featureOn.clear(); this.featureLast = pressed ?? []; return; }
    const now = (b: number): boolean => pressed[b] === true;
    const was = (b: number): boolean => this.featureLast[b] === true;
    const overlay = readOverlayButton();
    for (const { id } of PAGE_FEATURES) {
      this.features[id].forEach((t, slot) => {
        if (!t || t.kind === 'key' || t.button === overlay || (t.kind === 'combo' && t.modifier === overlay)) return;
        const k = `${id}:${slot}`;
        const on = t.kind === 'button' ? now(t.button) : now(t.modifier) && now(t.button);
        if (!on) { this.featureOn.delete(k); return; }
        if (this.featureOn.has(k)) return;
        if (this.featureFresh) { this.featureOn.add(k); return; }
        const press = !was(t.button) && (t.kind === 'button' || was(t.modifier));
        if (!press) return;
        this.featureOn.add(k);
        bindHooks.runFeature?.(id);
      });
    }
    this.featureLast = [...pressed];
    this.featureFresh = false;
  }
  focus(on: boolean): void { this.focused = on; this.reset(); }
  save(): void {
    if (this.profile && this.ambiguous && readPreference(this.profile) !== null) {
      this.stored = null;                                      // kept for the visit; the saved one is read again once one is unplugged
    } else if (this.profile) {
      savePreference(this.profile, JSON.stringify(this.config));
      // OBF-12's review, fold 1: what storage now holds, not what was meant -- a write it refused (full, unreachable)
      // leaves the text as it was, so the next poll keeps this config for the visit instead of reading the old one back.
      this.stored = readPreference(this.profile);
    }
    this.reset();
  }
  /**
   * STM.R1 (the owner, 2026-10-30: "The original triangle button (prone) gets disabled for this mode and the button bound to
   * is cloned over to PRONE in the separate binds"): entering SEPARATE, an unbound Prone takes the physical button
   * Triangle's binding drives now (`config.bindings[3]`, `PAD_BUTTON.Triangle`; a rebound Triangle's button, not the
   * button printed Triangle), saved under the profile. STM.R1a: a Prone already bound is kept (SEPARATE again brings back
   * what the player set), and Crouch is given nothing (unbound: L3 stays the fire mode, research 84 s6). Nothing without a
   * profile (no pad read yet), with Triangle unbound, or where Crouch already holds that button (the two binds never
   * share one, `./padBinding`'s conflict). Answers whether the profile changed. A browser adaptation (OT.R28).
   */
  cloneTriangleToProne(): boolean {
    const triangle = this.config.bindings[PAD_BUTTON.Triangle] ?? -1;
    if (!this.profile || this.config.prone >= 0 || triangle < 0 || triangle === this.config.crouch) return false;
    this.config.prone = triangle;
    this.save();
    return true;
  }
  /**
   * SEP-SHOW (the owner, 2026-10-31, seat 5d: "Yes, with those defaults"): entering SEPARATE, a pad with a touchpad
   * (`padHasTouchpad`) gets Crouch on the touchpad's click (`TOUCHPAD_BUTTON`), saved under the profile -- only when Crouch
   * is unbound and the touchpad is free: none of the sixteen bindings drives it, Prone's bind is not on it, and it is not
   * the overlay's opening button (`overlayButton`, `../modern/overlay/binding` `readOverlayButton`). Called after
   * `cloneTriangleToProne`, at the mode change only (never at a pad connected later). Answers whether Crouch was bound.
   * A browser adaptation (OT.R28).
   */
  bindTouchpadCrouch(overlayButton: number): boolean {
    const c = this.config;
    if (!this.profile || !padHasTouchpad(this.raw) || c.crouch >= 0) return false;
    if (c.bindings.includes(TOUCHPAD_BUTTON) || c.prone === TOUCHPAD_BUTTON || overlayButton === TOUCHPAD_BUTTON) return false;
    c.crouch = TOUCHPAD_BUTTON;
    this.save();
    return true;
  }
  /**
   * PS2P: the chosen pad gives its face buttons' pressure -- the profile's explicit `nativePressure` (Phil's field, kept
   * by `parseController`; no row sets it now), else `./pressureDetect`'s detection. A browser adaptation.
   */
  pressureCapable(): boolean { return this.config.nativePressure ?? pressureDetector.capable(this.raw); }
  /**
   * PAD-DS3 part 5 (reading, pending review; research 373, section 7): the pressure, 0..1, of the pad button Fire is on,
   * for the grenade throw's power (`./grenadeCore` `GrenadeSource.firePressure`) -- only where the original would read one:
   * the active preset's Fire (`map`, the original's control map) on R1 or X (`THROW_PRESSURE_BUTTONS_READING`). Null --
   * the throw feeds 1, exactly as before (the controller's ruling F5 = option A, a browser adaptation: the port's
   * rebinding and a digital pad have no original) -- on a pad not pressure-capable (`pressureCapable`), with no standard
   * pad read or the page unfocused, with the preset's Fire on any other button or on more than one, with the profile
   * driving that logical button from another physical one (rebound), or with SEPARATE's Crouch or Prone bound to that
   * physical button in the match (taken from the game, `poll`; the review's F2). The value is the button's own as the reader gives it:
   * the WebHID reader's byte / 255 (`./pressurePad`, `PRESSURE_SCALE`'s scale), or the Gamepad API's analog value (the
   * browser's scale; an adaptation).
   */
  firePressure(map: PadMap = activePadMap()): number | null {
    const pad = this.view;
    if (!pad || !this.focused || !this.pressureCapable()) return null;
    const fire = map.lanes.filter(([, lane]) => lane === 'fire');
    if (fire.length !== 1 || !THROW_PRESSURE_BUTTONS_READING.includes(fire[0]![0])) return null;
    const logical = PAD_BUTTON[fire[0]![0]];
    if ((this.config.bindings[logical] ?? -1) !== logical) return null;
    // Review F2: SEPARATE's Crouch or Prone bind on that physical button takes it from the game in the match (`poll`'s
    // `taken`, the same test): it cannot fire, so a throw another input starts while it is held feeds 1.
    // Comparing the LOGICAL index with the binds (physical buttons) is valid only because the unrebound guard above makes
    // physical == logical here; an edit to that guard must revisit this line.
    const c = this.config;
    if (this.releaseCrouch && controllerStanceMode() === 'separate' && (logical === c.crouch || logical === c.prone)) return null;
    const v = pad.buttons[logical]?.value;
    return v !== undefined && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null;
  }
  /**
   * PS2P (the owner, 2026-11-01: "default to the new separate mode we have with the two states bound"): entering SEPARATE
   * on a pressure-capable pad, an unbound Crouch takes the button Prone was cloned onto (Triangle's, `cloneTriangleToProne`):
   * one button, light and firm (`StancePress`). Called after `cloneTriangleToProne` and before `bindTouchpadCrouch` (which
   * then finds Crouch bound). Answers whether Crouch was bound. A browser adaptation (OT.R28).
   */
  bindPressureCrouch(): boolean {
    const c = this.config;
    if (!this.profile || !this.pressureCapable() || c.crouch >= 0 || c.prone < 0 || c.prone !== c.bindings[PAD_BUTTON.Triangle]) return false;
    c.crouch = c.prone;
    this.save();
    return true;
  }
  /**
   * LATER 3598: whether `button`'s press is read by its pressure from now on. The pad is known to give one: seen by the
   * detector (`./pressureDetect`), or said so by the profile and seen on this button. A pad that only ever sends off and
   * full is never read so, or its every press were the full one and no crouch were left. Nor is a button without a
   * pressure of its own (`PRESSURE_BUTTONS`). A press keeps the rule it began with to its end, the frame it is let go on
   * included: the rule is asked on a press's first frame and at rest after it. A WebHID DualShock 3 needs one value between
   * off and full, so its first press counts (a digital adapter's byte reads its ends alone); the detector's own is two.
   */
  private readByPressure(button: number, value: number, down: boolean): boolean {
    const pad = this.raw, own = this.config.nativePressure, before = this.stanceByPressure;
    if (!pad || own === false || !PRESSURE_BUTTONS.has(button)) this.stanceByPressure = false;
    else {
      const key = `${pad.id}:${button}`;
      if (value > 0 && value < 1) this.gavePressure.add(key);
      if (!this.stanceWasDown) this.stanceByPressure = pressureDetector.capable(pad) || ((own === true || pad.id === PRESSURE_PAD_ID) && this.gavePressure.has(key));
    }
    // The press steps once a 30 Hz game frame, so one that ended under the other rule can still be in the reader here.
    if (this.stanceByPressure !== before) this.press.dropPress();
    this.stanceWasDown = down;
    return this.stanceByPressure;
  }
  /** The chosen pad's layout: one taught on its profile, else a built-in one; null for a standard pad or an unknown one. */
  layout(): PadLayout | null {
    if (!this.raw || this.raw.mapping === 'standard') return null;
    return this.config.layout ?? knownLayout(this.raw);
  }
  /**
   * OBF-9 (a browser adaptation): a chosen pad that drops and returns -- a Bluetooth pad sleeping or leaving range does -- comes
   * back at another index, so its key (`index:id`) no longer matches. The one connected pad with the chosen pad's id is that
   * pad; with two such (identical pads) nothing is guessed.
   */
  /**
   * BIND-COLUMN: the binds read again when what is stored changed -- one string compare a frame, beside OBF-12's profile
   * read; parsed (`parsePadBinds`) only on a change, the modifier state reset with it. A version 1 record (h59U9CLb's
   * extras) is migrated and written back as version 2 at once, and what it could not carry is said once
   * (`takeBindsNotice`), kept in the record. The overlay's button and SEPARATE's held binds are read at each apply
   * (`extrasContext`), so nothing stored is dropped for them. The page features' binds are read the same way.
   */
  private readExtras(): void {
    const key = this.profile ? padExtrasKeyOf(this.profile) : '';
    const raw = key ? readPreference(key) : null;
    if (raw !== this.bindsRead) {
      this.bindsRead = raw;
      const p = parsePadBinds(raw, lanesOfRow);
      this.binds = p.binds;
      if (p.migrated && key) {
        savePreference(key, padBindsRecord(p.binds));
        this.bindsRead = readPreference(key);
        if (p.notCarried.length) notices.push(notCarriedWords(p.notCarried));
      }
      this.extrasState.reset();
      this.keyCodes = padBindsKeyCodes(this.binds);
      this.featuresRead = undefined;                      // SF-2: the damage report's default read again against them
    }
    profileKeys.codes = this.keyCodes;                    // SF-2: the profile's key codes, handed to the stored binds' readers
    const f = storedFeatureRecord();
    if (f !== this.featuresRead) { this.featuresRead = f; this.features = parseFeatureBinds(f, this.keyCodes); }
    boundKeys.want(bindCodes(this.binds, this.features));
  }
  /**
   * h59U9CLb: what validating an extra reads now -- the overlay's opening button, and in SEPARATE the Crouch and Prone
   * binds' buttons (never a modifier) -- for this reader's load and the mapping screen's listen alike.
   */
  extrasContext(separate = controllerStanceMode() === 'separate'): PadExtrasContext {
    return { overlayButton: readOverlayButton(), heldBinds: separate ? [this.config.crouch, this.config.prone].filter((b) => b >= 0) : [] };
  }
  /** h59U9CLb: the profile holds an extras record (any, empty included). */
  hasStoredExtras(): boolean { return !!this.profile && readPreference(padExtrasKeyOf(this.profile)) !== null; }
  /**
   * BIND-COLUMN: `b` kept under the profile's key (version 2; SEP-ROWS's "don't lose existing settings": every slot is
   * kept whatever the mode, a held-bind modifier skipped only at the apply), read back at once.
   */
  saveBinds(b: PadBinds): void {
    if (!this.profile) return;
    savePreference(padExtrasKeyOf(this.profile), padBindsRecord(b));
    this.bindsRead = undefined;
    this.readExtras();
  }
  private sameId(): PadLike | undefined {
    const id = this.selection.slice(this.selection.indexOf(':') + 1);
    const same = this.devices.filter((p) => p.id === id);
    return same.length === 1 ? same[0] : undefined;
  }
  /** Each pad's buttons at the last read, by its key: a take-over asks for a press made since (`poll`). */
  private downBefore = new Map<string, boolean[]>();
  /** Another pad's press made while the pad in use lay idle, waiting to stand long enough: its button and when, by its key. */
  private takeover = new Map<string, { button: number; at: number }>();
  /** When the pad in use was last pressed or pushed (`performance.now`); none yet, long ago. */
  private usedAt = -Infinity;
  poll(source: PadSource): PadLike | null {
    this.polls++;
    const proneDownAt = this.proneDownAt;
    this.proneDownAt = null;                           // OT.R107's fold: set again below while the pressure-read Prone is down
    this.devices = connectedPads(source);
    const kept = this.selection === 'auto'
      ? this.devices.find((p) => padKey(p) === this.identity && p.mapping === 'standard') ?? this.devices.find((p) => p.mapping === 'standard') ?? this.devices[0]
      : this.devices.find((p) => padKey(p) === this.selection) ?? this.sameId();
    // Two standard pads on Automatic: the one in use is kept, but while it lies idle a button pressed on another takes
    // over -- a pad missing for one read gets the page back so. Only a fresh press does: a button up at the read before
    // (a pad lying on its trigger, or first seen with one down, takes nothing), and a stick may only be drifting. And only
    // one that stands: a copy of the same controller shows its press here a read or two before the pad in use does.
    const before = this.downBefore, at = performance.now();
    this.downBefore = new Map(this.devices.map((p) => [padKey(p), p.buttons.map(buttonDown)]));
    const stands = (p: PadLike): boolean => {
      const key = padKey(p), was = before.get(key), waiting = this.takeover.get(key);
      const held = waiting ? p.buttons[waiting.button] : undefined;
      if (waiting && held && buttonDown(held)) return at - waiting.at >= PAD_TAKEOVER_STAND_MS_ADAPTATION;
      const button = was ? p.buttons.findIndex((b, i) => buttonDown(b) && was[i] === false) : -1;
      if (button >= 0) this.takeover.set(key, { button, at }); else this.takeover.delete(key);
      return false;
    };
    const used = !!kept && (kept.buttons.some(buttonDown) || kept.axes.some((a) => Math.abs(a) > 0.45));
    if (kept && padKey(kept) !== this.identity) this.usedAt = -Infinity;
    if (used) this.usedAt = at;
    const idle = this.selection === 'auto' && kept?.mapping === 'standard' && !used && at - this.usedAt >= PAD_TAKEOVER_IDLE_MS_ADAPTATION;
    if (!idle) this.takeover.clear();
    const chosen = (idle ? this.devices.find((p) => p !== kept && p.mapping === 'standard' && stands(p)) : undefined) ?? kept;
    if (chosen !== kept) { this.usedAt = at; this.takeover.clear(); }
    this.raw = chosen ?? null;
    this.view = null;
    this.extrasPressed = null;
    this.crouch = false;
    this.prone = false;
    const identity = chosen ? padKey(chosen) : '';
    const moved = identity !== this.identity;
    if (moved) { this.identity = identity; this.profile = chosen ? profileKey(chosen) : ''; }
    // Two pads of one model share the profile. An ordinary pad's is right for both; a taught one's may not be (another pad
    // on the same adapter), so it is not read while both are connected, and `save` writes nothing over it.
    const twins = !!chosen && this.devices.filter((p) => profileKey(p) === this.profile).length > 1;
    const ambiguous = twins && chosen?.mapping !== 'standard';
    this.ambiguous = ambiguous;
    // OBF-12 (the owner, 2026-10-30: a Restore defaults "persisted despite the ui for prone saying disabled"): the profile
    // is read again whenever what is stored under it changes, not only when the pad changes -- the mapping screen's own
    // reader (`./padBinding`) writes it while the match's (`./setupPad` `GamePad`, made once at the mount) reads on, the
    // modern overlay drawing that screen over a running match. One string compare a frame; parsed only on a change.
    const stored = this.profile && !ambiguous ? readPreference(this.profile) : null;
    // The batch review: while identical pads make the profile ambiguous, only a new pad reloads -- never every frame (a
    // bind made then is kept, and a second identical pad plugged in leaves the first's config as it was).
    if (moved || (!ambiguous && stored !== this.stored)) {
      this.stored = stored;
      this.config = parseController(stored);
      this.reset();
    }
    // PS2P: the pad's pressure seen (`./pressureDetect`), at its first detection with no Stance mode stored the default is
    // only recorded -- never applied here, where the reader may be the match's (5d's fold, 2026-11-01: "The mode must never
    // change under the player in a match"); the front end's console applies it (`applyPressureDefault`).
    if (chosen && pressureDetector.observe(chosen) && !twins && readPreference(STANCE_MODE_KEY) === null) recordPressureDefault(chosen);
    // The delta review's S2 (stale): no chosen pad, no profile keys -- the damage report's default D is back for the stored
    // binds' readers (`profileKeys`; set again by `readExtras` once a pad is chosen).
    this.editing = this.editorActive?.() === true;
    if (!chosen) {
      this.stanceByPressure = false;
      this.stanceWasDown = false;                          // back with its button held, the press is asked its rule anew
      if (this.editing) this.editorPad?.(null);
      profileKeys.codes = [];
      return null;
    }
    // LATER 380: a pad of another layout taught by press (`./padLayout`, its profile's `layout`), or else one whose layout
    // is built in (`./padKnownLayouts`), is read through it as a standard pad -- the bindings, the calibration and the
    // binds below as for any standard pad.
    const layout = this.layout();
    const physical = chosen.mapping !== 'standard' && layout ? standardView(chosen, layout) : chosen;
    const pad = this.focused ? this.hudPad(physical, moved) : physical;
    if (pad.mapping === 'standard') this.view = pad;
    if (!this.focused) return null;
    if (this.neutral && this.waitForRest) {
      if (pad.buttons.some(buttonDown) || pad.axes.some((a) => Math.abs(a) > 0.45)) return null;
      this.neutral = false;
    }
    // A pad without the standard mapping and not taught is read as main read it before: its own layout, no bindings, no
    // calibration (the bindings are written in the standard positions; the review's last round).
    if (pad.mapping !== 'standard') { this.stanceByPressure = false; return pad; }
    const axes = [...pad.axes];
    const zones = padZones(this.config);   // LATER 1962: the left stick (axes 0/1) at its zone, the right (2/3) at its own
    // LATER 1962 (both reviews' F1): PZG leaves a stick at the default untouched here because the 0.15 adapter guards a pair
    // read whole off it; with the two zones unequal a mixed pair is shaped at 0, so such a stick is guarded here instead
    // (zero inside 0.15, its own push past it -- what the adapter and its inverse give a whole pair, unchanged).
    const unequal = zones[0] !== zones[1];
    for (const start of [0, 2]) {
      const zone = zones[start / 2]!;
      const sx = Number.isFinite(axes[start]) ? axes[start]! : 0, sy = Number.isFinite(axes[start + 1]) ? axes[start + 1]! : 0;
      const [x, y] = unequal && zone === PAD_DEAD_ZONE ? (Math.hypot(sx, sy) <= zone ? [0, 0] : [sx, sy]) : calibrateStick(sx, sy, zone);
      axes[start] = x; axes[start + 1] = y;
    }
    const released = { pressed: false, value: 0 };
    const held = (b: number): boolean => b >= 0 && !!pad.buttons[b] && buttonDown(pad.buttons[b]!);
    // STM.R1/STM.R1a (the owner, 2026-10-30: "only when SEPARATE is selected should the two separate bindings show";
    // leaving SEPARATE, "Kept, hidden"): the Crouch and Prone binds act in SEPARATE only. In COMBINED they stay in the
    // profile but are neither read nor masked -- their buttons are the game's own (Triangle's again, where Prone was
    // cloned from it). The mode is read here, each poll, beside OBF-12's profile read (one storage read; a change of mode
    // over a running match is taken at once), rather than handed in by each of the readers' callers.
    // Research 373: the reader's values are pressure (the WebHID pad's, or the profile's word) -- carried to `padInput`'s
    // `stancePressure`; it decides nothing there (the press does: `stancePress`).
    const nativePressure = this.config.nativePressure ?? pad.nativePressure ?? false;
    const separate = controllerStanceMode() === 'separate';
    this.readExtras();
    // PS2P (the owner, 2026-11-01: "Keep our separate logic"): in SEPARATE on a pressure-capable pad the Prone bind's
    // button is read by its pressure (`StancePress`), its press handed on as the original's own (`Input.stancePress`); a
    // Crouch on a button of its own is held as on any pad.
    // LATER 3598 (the owner, 2026-12-24): COMBINED reads the button the player's stance is on the same way (Triangle, or
    // whatever is bound in its place), and so does SEPARATE with no Prone bound. Without pressure: COMBINED is B193's timed
    // tap and hold, and so is a SEPARATE button that Crouch and Prone share -- else it had a prone and no crouch.
    const c = this.config;
    const stanceLogical = PAD_BUTTON[activePadMap().lanes.find(([, lane]) => lane === 'stance')?.[0] ?? 'Triangle'];
    const viaStance = !separate || c.prone < 0;
    const own = viaStance ? c.bindings[stanceLogical] ?? -1 : c.prone;
    // Whether it is down is asked as of every button (`buttonDown`: the pad's `pressed`, or half pressure and more); the
    // pressure says only light or full. That a press is ARMED by the pad's digital bit and not by its pressure is the
    // original's (`+7`, `FUN_002d9ff0` D:L179137-179171; r0004 `FUN_002f7020` D4:L199660, asked at D4:L494269-494271); once
    // armed it follows the pressure and asks the bit no more (D4:L494273-494283). Taking no pressure while the button is up
    // is ours (a browser adaptation): what the byte still reads then -- falling, or a worn button's 1 or 2 of 255 -- is no press.
    const ownButton = own >= 0 ? pad.buttons[own] : undefined, ownPressed = !!ownButton && buttonDown(ownButton);
    const ownValue = ownPressed ? ownButton!.value : 0;
    let press: 'light' | 'full' | null = null;
    if (pad.stanceCancelled === true) this.press.step(ownValue, true);
    else {
      this.readByPressure(own, ownValue, ownPressed);
      for (let n = this.pressSteps(); n > 0; n--) press = this.press.step(ownValue) ?? press;
    }
    const byPressure = this.stanceByPressure;
    if (byPressure && ownPressed) this.proneDownAt = proneDownAt ?? this.polls;
    if (!byPressure) press = null;
    const shared = separate && !byPressure && c.prone >= 0 && c.crouch === c.prone;
    this.crouch = separate && c.crouch !== c.prone && held(c.crouch);
    this.prone = separate && !byPressure && !shared && held(c.prone);
    // STM.R1 ("The original triangle button (prone) gets disabled for this mode"), as the review's F1 settled it (the
    // controller's call, 2026-10-30): in SEPARATE Triangle's stance is off only while the profile's Prone is bound, so no
    // way into SEPARATE -- a Separate saved under PP-5, one chosen with no pad read, a pad never read since, Restore
    // defaults -- leaves the pad without a stance; with Prone unbound Triangle keeps the original's tap and hold
    // (`./stanceButton` `PAD_STANCE_SEPARATE`, H338). Here, not in `./matchLanes`: this reader is where the mode and the
    // profile are both known. Off, Triangle's logical button is taken from the game as a bind's button is (in the match
    // only, `releaseCrouch`; the menus keep it); with Prone cloned on it (`cloneTriangleToProne`) it is Prone's already.
    // OT.R107 (below): taken from the stance lane only -- the Prone button serves Triangle's action everywhere else.
    const triangleOff = separate && this.config.prone >= 0 && !shared;
    // The Crouch and Prone binds take their buttons from the pad in the match (`releaseCrouch`), as the shortcut did.
    const taken = (physical: number, logical: number): boolean => this.releaseCrouch
      && ((separate && (physical === this.config.crouch || physical === this.config.prone)) || (triangleOff && logical === PAD_BUTTON.Triangle));
    this.extrasPressed = physicalPressed(pad.buttons);
    const buttons = this.config.bindings.map((physical, logical) => physical >= 0 && taken(physical, logical) ? released : pad.buttons[physical] ?? released);
    // OT.R107 (the owner, 2026-11-06: "everywhere that people have assigned prone when in separate mode should also serve
    // the action of triangle"): in the match, with Triangle's stance off, the logical Triangle is held by the Prone bind's
    // button -- on a pressure pad any press, light or full -- and
    // by Triangle's own button where it is not Crouch's, for every reader of Triangle but the stance lane: the pad says
    // `stanceOff` and `./gamepad` `stanceLane` takes none of it. So the START menu's close on its release (`FUN_002041e0`
    // D:L61669-61671), its confirm's BACK (D:L61878-61882), WEAPON EXCHANGE's back, the ARMORY's, the Chat menu's, the R2
    // inventory's close and the spectator's jump read it as the original's Triangle; the press stays Prone's in the game.
    // The fold (b6's call): the front end's reader (`releaseCrouch` false: no stance lane, nothing taken) has the Prone
    // button hold the logical Triangle too, Triangle's own button kept -- only where no logical button is bound to the
    // Prone button (the fold's review F1: the console dispatches every logical button down, so a button with its own job
    // keeps it alone; cloned on Triangle's own button, nothing changes).
    // LATER 1175 (X7; the owner, 2026-11-18: "approved, assign" to "should the touchpad (the Crouch bind) close menus the
    // way Triangle does?", then "it should be any bound control to crouch not just touch pad"): the Crouch bind's button
    // -- whatever the live profile binds it to, SEP-SHOW's touchpad or a remap -- holds the logical Triangle the same way,
    // under the same `stanceOff` (the press stays Crouch's in the game: `this.crouch`), and in the front end only where no
    // logical button is bound to it, as Prone's. Only with Triangle's stance off: with Prone unbound Triangle is the
    // stance's, and a Crouch held as Triangle would be a stance press.
    const free = (b: number): boolean => this.releaseCrouch || !c.bindings.some((ph, lg) => ph === b && lg !== PAD_BUTTON.Triangle);
    const proneFree = free(c.prone);
    const crouchDown = c.crouch >= 0 && c.crouch !== c.prone && free(c.crouch) && held(c.crouch);
    let triangleFromProneOnly = false;
    if (triangleOff && (proneFree || crouchDown)) {
      const p = pad.buttons[c.prone];
      const proneDown = proneFree && !!p && buttonDown(p);
      const own = c.bindings[PAD_BUTTON.Triangle] ?? -1;
      const ownDown = own >= 0 && (!this.releaseCrouch || (own !== c.prone && own !== c.crouch)) && held(own);
      triangleFromProneOnly = (proneDown || crouchDown) && !ownDown;
      buttons[PAD_BUTTON.Triangle] = proneDown ? { pressed: true, value: p!.value } : crouchDown ? pad.buttons[c.crouch]!
        : ownDown ? pad.buttons[own]! : proneFree ? released : buttons[PAD_BUTTON.Triangle]!;
    }
    // LATER 3598: the stance's button held from its first pressure on, as the press is (OT.R107's rule for Prone's); and the
    // shared button's timed tap and hold.
    const byStance = this.releaseCrouch && byPressure && viaStance;
    if (byStance && ownPressed) buttons[stanceLogical] = { pressed: true, value: ownValue };
    if (this.releaseCrouch && shared) buttons[stanceLogical] = ownButton ?? released;
    return { ...pad, id: pad.id, index: pad.index, connected: pad.connected, mapping: pad.mapping, nativePressure,
      ...(byStance ? { stanceByPressure: true } : {}), ...(press ? { stancePress: press } : {}), stanceCancelled: pad.stanceCancelled, axes,
      stickZone: zones[0], stickZones: zones,   // PZG: the zones the sticks were guarded with, for `padStick` and `padRaw` (LATER 1962: [left, right])
      ...(this.releaseCrouch && triangleOff ? { stanceOff: true } : {}),
      ...(this.releaseCrouch && triangleFromProneOnly ? { triangleFromProneOnly: true } : {}), buttons };
  }
}
