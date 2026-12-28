import { pressurePad, type PressureDiagnostics, type PressureHidMode, type PressureLinkStatus } from './pressurePad';
import { pressureConnectAbsent, pressureConnectOffered } from './pressureDetect';
import { ControllerInput, MENU_REQUIRED, PRESSURE_BUTTONS, PRESSURE_PAD_KEY, boundKeys, buttonDown, connectedPads, padHasTouchpad, pressureFallback, resolveConflict } from './controllerInput';
import { readOverlayButton } from './modern/overlay/binding';
import { controllerLabelFamily, isSteamFamily, steamButtonName } from './controllerLabels';
import type { PadLike, PadSource } from './gamepad';
import {
  HOLD_TO_BIND_MS_ADAPTATION, STANDARD_AXIS_COUNT, STANDARD_BUTTON_COUNT, TEACH_STEPS, detectAxis, detectSource, hatIndex, parseLayout,
  sameSource, settledTrigger, type PadLayout, type RawAxis, type RawSource, type TeachStep,
} from './padLayout';
import { PAD_SELECTION_KEY } from './setupPad';
import { PAD_BUTTON_NAMES, SETUP_KEY, controllerStanceMode, defaultController, padZones, readPreference, resetPadZones, savePreference, setPadZone, type PadStickSide } from './startupSettings';
import {
  bindHooks, EMPTY_PAD_BINDS, KEY_READ_FEATURES, MODIFIER_CODES, PAGE_FEATURES, padBindsKeyCodes, parseFeatureBinds, sameThumb, sameTrigger, saveFeatureRow, storedFeatureRecord,
  triggerName, type FeatureBinds, type KeyTrigger, type PadButtonTrigger, type PadComboTrigger, type Trigger,
} from './padExtras';

/**
 * The pad-binding machine, with no DOM (CX-14 of `docs/plans/2026-10-11-console-launcher.md`; CX.R13, OT.R60): the
 * plumbing the setup page's Controller view (`mountControllerView`, retired with CX-26) held, lifted out so the console
 * launcher's button mapping screen (`./console/render/remap`, the grammar's pushed screen) drives the same rules over the
 * same keys. A browser adaptation with no original (MU.R1, OT.R28): settings and wiring, nothing of the
 * game's own behaviour.
 *
 * **The same keys.** It holds its own `./controllerInput` `ControllerInput` -- the class the game's `./setupPad`
 * `GamePad` reads through -- so every value goes where the game reads it: the device choice under `PAD_SELECTION_KEY`
 * (through `store`, the page's one storage door by default, `./startupSettings`), the bindings, dead zone and crouch
 * shortcut under the chosen pad's profile (`ControllerInput.save`, `s2u.startup.v1.pad.<profile>`, through the same door).
 *
 * **The same rules.** A binding is listened for only once every button is released, then taken from the one button
 * pressed; a button already bound asks Swap / Replace / Cancel (`resolveConflict`, which refuses to unbind Cross,
 * Circle, START or a d-pad direction, the question then staying); L1 + R1 together, 12 s with no press (`LISTEN_MS`), a lost window, a pad
 * that leaves or stops being standard-layout end it; Restore defaults writes `defaultController()`; the bindings, the dead
 * zone and the crouch shortcut change only with a standard-layout pad chosen (its profile is what they are saved under).
 *
 * The machine says what happened (`onChange`, one `BindingEvent` each); its host draws the words. Its frame is the
 * host's: `poll` reads the pads, `step` advances a listen, `frame` is both.
 */

/** The listen's timeout, as the setup page's (`ControllerSetup.listen`: 12000 ms). */
export const LISTEN_MS = 12000;
/** LATER 380: the teach pass ends when the pad has sent nothing this long (the way out; the port's own choice). */
export const TEACH_IDLE_MS_ADAPTATION = 20000;
/**
 * LATER 2019 (R509 part B; product track, a browser adaptation, OT.R28): the teach pass is a one-time wizard -- a pad
 * whose pass was skipped is kept "declined" under its own key, so the pass is offered once per pad. The key is the pad
 * profile's identity (`./controllerInput`'s profile key, `s2u.startup.v1.pad.<id JSON>`: id, mapping, button and axis
 * counts) under a prefix of its own, outside `.pad.` so no reader takes it for a profile; listed in `./pageStore`.
 */
export const TEACH_DECLINED_PREFIX = `${SETUP_KEY}.padTeachDeclined.`;
export const teachDeclinedKey = (pad: Pick<PadLike, 'id' | 'mapping' | 'buttons' | 'axes'>): string =>
  TEACH_DECLINED_PREFIX + JSON.stringify([pad.id, pad.mapping, pad.buttons.length, pad.axes.length]);
/**
 * The fresh review's SF-4 (a browser adaptation): what the pass and the draft keep for this page load where the store
 * refused the write (blocked site data) -- read back after each write; held here only while the store does not hold it.
 * The delta review's S1: at module scope, so it lives for the page load, not for one machine -- the console makes a new
 * PadBinding each time Button mapping opens. Keyed per pad as the store is (`teachDeclinedKey`, `teachDraftKey`).
 */
const padVisit = new Map<string, string>();
/** S1: the page load's visit store emptied (tests; a fresh page starts with none). */
export function resetPadVisit(): void { padVisit.clear(); }

/**
 * LATER 2019 half 2 (R509 part B, the owner's "bind rows directly"; the main controller's R523; a browser adaptation,
 * OT.R28): a declined pad's rows bind its RAW inputs directly, in any order, into a DRAFT -- a `PadLayout` as JSON, under
 * the pad profile's identity beside the declined record (the same pattern, listed in `./pageStore`). It survives a
 * reload and becomes the pad's layout only once the menus' eleven (`TEACH_STEPS`' required) are set, saved as the pass's
 * end saves it (`saveLayout`), the draft then cleared (written empty). Never written into the profile half-made.
 */
export const TEACH_DRAFT_PREFIX = `${SETUP_KEY}.padTeachDraft.`;
export const teachDraftKey = (pad: Pick<PadLike, 'id' | 'mapping' | 'buttons' | 'axes'>): string =>
  TEACH_DRAFT_PREFIX + JSON.stringify([pad.id, pad.mapping, pad.buttons.length, pad.axes.length]);
/** LATER 2019 half 2: the stick rows of a drafting pad listen by these ids, one per stick axis (`TEACH_STEPS`' axis steps). */
export const STICK_BIND_BASE = 100;
/**
 * LATER 2019 half 2: the pass's step a drafting row sets -- an action's (0-15) the standard button its default binding
 * sits on (`defaultController`), a stick row's its axis -- or undefined for any other listen.
 */
export function draftStepOf(action: number): TeachStep | undefined {
  if (action >= STICK_BIND_BASE && action < STICK_BIND_BASE + STANDARD_AXIS_COUNT) return TEACH_STEPS.find((s) => s.kind === 'axis' && s.target === action - STICK_BIND_BASE);
  if (!Number.isInteger(action) || action < 0 || action >= 16) return undefined;
  const target = defaultController().bindings[action]!;
  return TEACH_STEPS.find((s) => s.kind === 'button' && s.target === target);
}
/** LATER 2019 half 2: a drafting row's second slot (and Crouch, Prone) waits for the taught pad: said. */
export const DRAFT_PRIMARY_ONLY_WORDS = 'Set this controller\'s buttons in the Primary column first: the rest opens once the menus\' buttons are set.';
/**
 * The fresh review's SF-3 (a browser adaptation): a controller button pressed in the listen of a page feature read by its
 * own key listener (`./padExtras` `KEY_READ_FEATURES`: the scoreboard's hold, the chat openers, the damage report) -- refused,
 * said, never stored; those rows take a keyboard key only.
 */
export const KEY_READ_PAD_REFUSED_WORDS = 'This one takes a key.';
/**
 * Codex's review of aa57ac6f9b, finding 1; the main controller's ruling R538 (1) (a browser adaptation): a slot holding a
 * controller trigger, given the key a key-read row holds -- a swap would move the controller trigger into that row, which
 * reads no pad (`./padExtras` `parseFeatureBinds`), so the swap is never offered: refused in these words, naming the row,
 * the listen kept, both rows as they were.
 */
export const keyReadSwapRefusedWords = (row: string): string => `${row} takes a key, so it cannot swap with a controller button.`;
const HAT_WORDS = ['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'] as const;
/** LATER 2019 half 2: a raw input's words on a drafting row (the pad's own numbering, from 1). */
export function rawInputWords(r: RawSource | RawAxis): string {
  if ('button' in r) return `Button ${r.button + 1}`;
  if ('invert' in r) return `Axis ${r.axis + 1}${r.invert ? ' (reversed)' : ''}`;
  if ('hat' in r) return `Hat ${HAT_WORDS[hatIndex(r.to)] ?? ''}`.trim();
  return `Axis ${r.axis + 1} ${r.to > r.from ? '+' : '-'}`;
}
const emptyLayout = (): PadLayout => ({ version: 1, buttons: Array.from({ length: STANDARD_BUTTON_COUNT }, () => null), axes: Array.from({ length: STANDARD_AXIS_COUNT }, () => null) });
/** A step's entry in a layout (its source, or its stick axis), null while unset. */
const entryOf = (l: PadLayout, s: TeachStep): RawSource | RawAxis | null => (s.kind === 'button' ? l.buttons[s.target] : l.axes[s.target]) ?? null;
/** Every step the menus need (`TEACH_STEPS`' required) is set in `l`. */
const requiredSet = (l: PadLayout): boolean => TEACH_STEPS.every((s) => !s.required || entryOf(l, s) !== null);
/** Two captures are the same raw input: a stick axis and direction, or a source (`sameSource`). */
const sameRaw = (a: RawSource | RawAxis, b: RawSource | RawAxis): boolean => ('invert' in a || 'invert' in b)
  ? 'invert' in a && 'invert' in b && a.axis === b.axis && a.invert === b.invert
  : sameSource(a as RawSource, b as RawSource);

/** Where the device choice is read and written. */
export interface PadBindingStore {
  read(key: string): string | null;
  save(key: string, value: string): void;
}
/** The page's one storage door (`./startupSettings`). */
export const PAGE_BINDING_STORE: PadBindingStore = { read: readPreference, save: savePreference };

export interface PadBindingOptions {
  /** The pads (`navigator` in a page). */
  pads?: PadSource;
  /** The clock of the listen timeout (`performance.now` in a page; the frame's `now` is on the same base). */
  now?: () => number;
  store?: PadBindingStore;
  /** LATER 380: how long the one button is held before it binds (`HOLD_TO_BIND_MS_ADAPTATION`; 0 takes the press at once). */
  holdMs?: number;
}

export type Resolution = 'swap' | 'replace' | 'cancel';

/**
 * The conflict's question: the button pressed for `action` already drives `occupied`; `refused` once a Replace was refused.
 * BIND-COLUMN: a trigger another slot holds (a key, a second slot's button or combo, a page feature's) asks it too --
 * `slot` the listened slot, `occupiedSlot` the other's, `swap` false where the old trigger cannot go there (a pad
 * button into a primary that holds a key); `physical` is then `TRIGGER_TOKEN` unless the trigger is one pad button.
 */
export interface BindingQuestion { action: number; physical: number; occupied: number; refused: string | null; slot?: Slot; occupiedSlot?: Slot; swap?: boolean }

/** Why a listen ended without a binding. `idle`: the host stopped it (a lost window, a new device, Restore, hidden). */
export type BindingEnd = 'idle' | 'cancelled' | 'timeout' | 'disconnected';

export type BindingEvent =
  | { kind: 'listen'; action: number }
  | { kind: 'released'; action: number }
  | { kind: 'conflict'; question: BindingQuestion }
  | { kind: 'refused'; question: BindingQuestion; words: string }
  | { kind: 'bound'; action: number; physical: number }
  | { kind: 'end'; action: number; why: BindingEnd }
  | { kind: 'restored' }
  | { kind: 'config' }
  | { kind: 'device' }
  /** LATER 380: the teach pass's step `step` (`TEACH_STEPS`) waits for its input; `taught`: the layout saved. */
  | { kind: 'teach'; step: number }
  | { kind: 'taught' }
  /** LATER 2019 half 2: a drafting row set (or cleared) in the draft; the eleven set say `taught` instead. */
  | { kind: 'drafted'; action: number }
  /** BIND-COLUMN: a slot set by a listen (a second slot, a key, a page feature's) or cleared (`clearSlot`). */
  | { kind: 'slot'; action: number; slot: Slot };

/** One logical button (`PAD_BUTTON_NAMES`' order) and the physical button that drives it (-1 unbound). */
export interface BindingAction { index: number; name: string; physical: number; custom: boolean }

/**
 * PP-5 (OT.R67; PP.R1: "bind prone and crouch as two separate keybinds, as those who use emulators do"): the Crouch and
 * Prone binds are listened for as the sixteen are (`listen`), by these ids after them. A bind takes a button an action
 * uses without a question -- the match masks it (`./controllerInput`, as the crouch shortcut did) -- and asks Swap /
 * Replace / Cancel when the other bind holds it. Each is unbound by default.
 */
export const CROUCH_BIND = 16;
export const PRONE_BIND = 17;
/**
 * BIND-COLUMN (product track; a browser adaptation, OT.R28, OT.R169): each row's two slots -- 0 the primary (today's
 * binding: a pad button, or a key in its place), 1 the second (one more trigger for the same logical button: a pad
 * button held, a held combo, or a key; h59U9CLb's extra binds' place, `./padExtras` `PadBinds`). The page features'
 * rows (`./padExtras` `PAGE_FEATURES`) listen by the ids from `FEATURE_BIND_BASE`, both slots alike.
 */
export type Slot = 0 | 1;
export const FEATURE_BIND_BASE = 20;
/** The conflict question's `physical` for a trigger that is not one pad button (a key, a combo): `label` names it. */
export const TRIGGER_TOKEN = 1000;
/** The page feature a listen id is (`FEATURE_BIND_BASE + i`), or undefined. */
export const featureOfBind = (action: number): (typeof PAGE_FEATURES)[number] | undefined => (action >= FEATURE_BIND_BASE ? PAGE_FEATURES[action - FEATURE_BIND_BASE] : undefined);

const XBOX_NAMES = ['A / Cross', 'B / Circle', 'X / Square', 'Y / Triangle', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS'];
/** OBF-10: the standard mapping's centre button (16), the Xbox pad's Guide (`../modern/overlay/binding` names it so). */
const XBOX_GUIDE = 16;
/**
 * OBF-10 (the owner: "playstation pad rebinding on the menu"; a browser adaptation): a PlayStation pad's own print for the
 * buttons it names otherwise than the PS2 pad -- 8 Share (Create on a DualSense), 9 Options, 16 the PS button, 17 the
 * touchpad's click -- where the PS2's words (Select, Start) or "Button 17 / 18" named them on the mapping screen, its
 * toast and its question. The sixteen actions keep the PS2's names (`PAD_BUTTON_NAMES`); only the physical button's
 * label changes, as an Xbox pad's does.
 */
const PLAYSTATION_NAMES: Readonly<Record<number, string>> = { 8: 'Share', 9: 'Options', 16: 'PS', 17: 'Touchpad' };
/** The DualSense pads (and the Edge), whose button 8 is printed Create: by name, or Sony's products 0ce6 and 0df2. */
const DUALSENSE_ID = /dualsense|0ce6|0df2/i;

/**
 * LATER 2013 (i) (DS3-SXS-ROWS; product track, a browser adaptation, OT.R28 -- nothing of the game): at a page's load, a
 * DualShock 3 this origin was already granted is re-opened (`pressurePad.reopen`: `getDevices()`, no chooser, no gesture)
 * and, once open, made the page's pad as Connect makes it (`PadBinding.connectPressure` -> `select`): its key kept under
 * `PAD_SELECTION_KEY` in `store`, the one record every page reader reads, and `pad` (a live reader, when one exists) told.
 * Only where no other pad is chosen: the stored choice absent, '' or 'auto' (Automatic selection -- what `GamePad.poll`
 * and this machine read an absent or empty one as, `./setupPad` `|| 'auto'`), or already the DS3's own key. A pad the
 * player chose (Options > Controller) is left alone and the reader only opened (the fresh review's finding 1).
 * B251: the key kept is the player's wish; until the pad gives a readable frame the pages read the normal pad
 * (`./controllerInput` `connectedPads`, `pressureFallback`).
 * Answers whether it re-opened one; without WebHID or a granted pad it changes nothing and never throws.
 */
export async function reopenPressurePad(o: { access?: Parameters<typeof pressurePad.reopen>[0]; store?: PadBindingStore; pad?: { select(key: string): void } } = {}): Promise<boolean> {
  if (!await pressurePad.reopen(o.access)) return false;   // no access given: the page's own navigator.hid
  const key = PRESSURE_PAD_KEY;
  const store = o.store ?? PAGE_BINDING_STORE;
  const chosen = store.read(PAD_SELECTION_KEY) || 'auto';
  if (chosen !== 'auto' && chosen !== key) return true;   // another pad chosen: open, never re-selected over it
  store.save(PAD_SELECTION_KEY, key);
  o.pad?.select(key);
  return true;
}

export class PadBinding {
  readonly input = new ControllerInput();
  /** The player's choice (`auto` or a pad's `index:id`); the pad read may be another while it cannot be read (B251, `poll`). */
  private wanted: string;
  private readonly pads: PadSource;
  private readonly clock: () => number;
  private readonly store: PadBindingStore;
  private readonly subs = new Set<(e: BindingEvent) => void>();
  private at = -1;
  private wasReleased = false;
  private until = 0;
  private asked: BindingQuestion | null = null;
  private readonly holdMs: number;
  /** The one button held toward a binding, and since when (-1 none). */
  private holdPhysical = -1;
  private holdSince = 0;
  /** LATER 380's pass: the step (-1 none), the pad at rest, the layout taught so far, the input held, a release awaited. */
  private teachAt = -1;
  private teachRest: Pick<PadLike, 'buttons' | 'axes'> | null = null;
  private teachLayout: PadLayout | null = null;
  private teachHeld: RawSource | RawAxis | null = null;
  private teachWait = false;
  private teachIdle = 0;
  /** LATER 2019: a taught Circle ('skip') or Cross ('next') held toward a tap, and since when. */
  private teachTap: 'skip' | 'next' | null = null;
  private teachTapSince = 0;
  /** LATER 2019 half 2: the listen is a drafting row's (the raw capture of the pass, `rawHeld`, into the draft). */
  private rawListen = false;
  /** BIND-COLUMN: the slot listened for; a second slot's first button held so far (-1 none); the trigger a question waits on. */
  private slot: Slot = 0;
  private slotMod = -1;
  private pending: Trigger | null = null;

  constructor(o: PadBindingOptions = {}) {
    this.pads = o.pads ?? ((globalThis.navigator ?? {}) as PadSource);
    this.clock = o.now ?? ((): number => globalThis.performance?.now() ?? Date.now());
    this.store = o.store ?? PAGE_BINDING_STORE;
    this.holdMs = o.holdMs ?? HOLD_TO_BIND_MS_ADAPTATION;
    this.wanted = this.store.read(PAD_SELECTION_KEY) || 'auto';   // the device chosen on an earlier visit
    this.input.select(this.wanted);
  }

  /** Says each change; answers the unsubscribe. */
  onChange(cb: (e: BindingEvent) => void): () => void { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  private emit(e: BindingEvent): void { for (const cb of [...this.subs]) cb(e); }

  /* ---------- reads ---------- */

  /** The pad read this frame (the chosen one, or the automatic choice), raw; null without one. */
  get raw(): PadLike | null { return this.input.raw; }
  /** A standard-layout pad is chosen. */
  standard(): boolean { return this.input.raw?.mapping === 'standard'; }
  /** The chosen pad reads as the standard layout -- a standard pad, or one of another layout taught (LATER 380): the
   *  bindings, dead zone and binds can change. */
  usable(): boolean { return !!this.input.raw && (this.standard() || !!this.input.layout()); }
  /** A pad of another layout is chosen, taught or not: the pass can teach it (LATER 380). */
  teachable(): boolean { return !!this.input.raw && !this.standard(); }
  /** The chosen pad has a touchpad's click (a Sony pad of the standard layout with more than 17 buttons). */
  touchpad(): boolean { return padHasTouchpad(this.input.raw); }
  /** A listen's name: an action's (`PAD_BUTTON_NAMES`), or Crouch and Prone (PP-5). */
  bindName(action: number): string {
    if (action >= STICK_BIND_BASE) return draftStepOf(action)?.name ?? '';
    return action === CROUCH_BIND ? 'Crouch' : action === PRONE_BIND ? 'Prone' : featureOfBind(action)?.name ?? PAD_BUTTON_NAMES[action] ?? '';
  }
  /** BIND-COLUMN: the slot listened for (0 the primary, 1 the second). */
  listeningSlot(): Slot { return this.slot; }
  /** BIND-COLUMN: a second slot's (or a feature's) first button held so far in its listen (-1 none): a combo's modifier. */
  comboModifier(): number { return this.at >= 0 && (this.slot === 1 || this.at >= FEATURE_BIND_BASE) ? this.slotMod : -1; }
  /**
   * BIND-COLUMN: the page features' binds as stored (Streamer mode's Ctrl+Shift+S where none is). SF-2: the damage report's
   * default D yields to a D in the chosen pad profile's key slots (`padBindsKeyCodes`), so its row reads unbound then.
   */
  features(): FeatureBinds {
    const raw = storedFeatureRecord();
    const codes = padBindsKeyCodes(this.input.binds), held = codes.join(' ');
    if (!this.featuresSeen || this.featuresSeen.raw !== raw || this.featuresSeen.held !== held) this.featuresSeen = { raw, held, binds: parseFeatureBinds(raw, codes) };
    return this.featuresSeen.binds;
  }
  /** The page features' record last parsed, by its text and the profile's key codes (the screen reads it a row at a time). */
  private featuresSeen: { raw: string | null; held: string; binds: FeatureBinds } | null = null;
  /**
   * BIND-COLUMN: what a row's slot holds -- an action's primary (its key, else its pad button), its second, Crouch's or
   * Prone's one button, a page feature's either slot -- or null.
   */
  slotTrigger(action: number, slot: Slot): Trigger | null {
    const f = featureOfBind(action);
    if (f) return this.features()[f.id][slot];
    if (action === CROUCH_BIND || action === PRONE_BIND) { const p = slot === 0 ? this.bindOf(action) : -1; return p >= 0 ? { kind: 'button', button: p } : null; }
    const b = this.input.binds;
    if (slot === 1) return b.second[action] ?? null;
    const key = b.primaryKeys[action];
    if (key) return key;
    const p = this.input.config.bindings[action] ?? -1;
    return p >= 0 ? { kind: 'button', button: p } : null;
  }
  /** A trigger's words: a button's name (`label`), "L1 + Square", a key's ("Key F", "Ctrl+Shift+S"). */
  triggerWords(t: Trigger): string {
    return t.kind === 'key' ? triggerName(t) : t.kind === 'combo' ? `${this.label(t.modifier)} + ${this.label(t.button)}` : this.label(t.button);
  }
  /** A slot's words: its trigger's, or Unbound (a primary) / None (a second). */
  slotName(action: number, slot: Slot): string {
    const t = this.slotTrigger(action, slot);
    return t ? this.triggerWords(t) : slot === 0 ? 'Unbound' : 'None';
  }
  /** The sixteen logical buttons with their bindings. */
  actions(): BindingAction[] {
    const b = this.input.config.bindings;
    return PAD_BUTTON_NAMES.map((name, index) => ({ index, name, physical: b[index] ?? -1, custom: b[index] !== index }));
  }
  /** A physical button's name for the chosen pad (an Xbox or a PlayStation pad's own words, OBF-10; `Unbound` for -1). */
  label(physical: number): string {
    if (physical < 0) return 'Unbound';
    if (physical === TRIGGER_TOKEN) return this.pending ? this.triggerWords(this.pending) : '';
    const id = this.input.raw?.id ?? '';
    const family = controllerLabelFamily(id);
    if (isSteamFamily(family)) return steamButtonName(physical) ?? `Button ${physical + 1}`;
    if (family === 'xbox') return physical === XBOX_GUIDE ? 'Guide' : XBOX_NAMES[physical] ?? PAD_BUTTON_NAMES[physical] ?? `Button ${physical + 1}`;
    if (family === 'playstation' && PLAYSTATION_NAMES[physical]) return physical === 8 && DUALSENSE_ID.test(id) ? 'Create' : PLAYSTATION_NAMES[physical]!;
    return PAD_BUTTON_NAMES[physical] ?? `Button ${physical + 1}`;
  }
  /**
   * Browser adaptation: opt into real pressure; an on/off device cannot synthesize it. Research 373. B251: the pressure pad
   * is chosen at once, but the normal pad is read until it gives a readable frame (`poll`).
   */
  async connectPressure(): Promise<boolean> {
    if (!await pressurePad.connect()) return false;
    this.select(PRESSURE_PAD_KEY);
    return true;
  }
  /** PAD-DS3: the Connect row's state (`pressurePad.status()`), read-only. */
  pressureStatus(): PressureLinkStatus { return pressurePad.status(); }
  /** DS3-PRESSURE (f): the last report's readout (`pressurePad.diagnostics()`), read-only. */
  pressureDiagnostics(): PressureDiagnostics | null { return pressurePad.diagnostics(); }
  /** DS3-SXS: the connected WebHID device's mode (`pressurePad.mode()`: native, sxs, other), or null; read-only. */
  pressureMode(): PressureHidMode | null { return pressurePad.mode(); }
  /** PAD-DS3: the chosen pad gives pressure (a connected DS3 reader, a profile's flag, or a seen light press) -- hints only. */
  pressureCapable(): boolean { return this.input.pressureCapable(); }
  /** PS2P: the WebHID Connect row is offered -- Chromium (WebHID) with a 054c:0268 pad connected (`./pressureDetect`). */
  pressureConnectable(): boolean { return pressureConnectOffered(this.input.devices); }
  /** DS3-PRESSURE (c): why the Connect row is absent while a pad is present (`./pressureDetect`), or null -- words only. */
  pressureAbsent(): 'no-webhid' | 'wrapped' | null { return pressureConnectAbsent(this.input.devices); }
  /**
   * PS2P: the chosen pad is pressure-capable and SEPARATE's Crouch and Prone share one button -- its light and its firm
   * press (`ControllerInput.poll`, `StancePress`); the mapping's two rows say which. Never on a button that gives no
   * pressure (`PRESSURE_BUTTONS`), nor `pressureLight` below: the game times that one, or goes prone at once.
   */
  pressureSplit(): boolean { const c = this.input.config; return PRESSURE_BUTTONS.has(c.prone) && c.crouch === c.prone && this.input.pressureCapable(); }
  /**
   * PS2P fold (seat 5d, 2026-11-01): the physical button whose light press is Crouch's while pressure is active -- SEPARATE,
   * a pressure-capable pad, Prone bound (`ControllerInput.poll`'s `StancePress` reads Prone's button) -- else -1.
   */
  pressureLight(): number {
    const c = this.input.config;
    return controllerStanceMode() === 'separate' && PRESSURE_BUTTONS.has(c.prone) && this.input.pressureCapable() ? c.prone : -1;
  }
  /** LATER 1962: the two sticks' dead zones, [left, right] (`padZones`). */
  deadZones(): readonly [number, number] { return padZones(this.input.config); }
  crouch(): number { return this.input.config.crouch; }
  prone(): number { return this.input.config.prone; }
  selection(): string { return this.wanted; }
  /** The logical button listened for, or -1. */
  listening(): number { return this.at; }
  /** The machine's clock (the host's frame base): BIND-COLUMN's unbind hold is timed on it. */
  now(): number { return this.clock(); }
  /** Every button has been released since the listen began (the next single press is taken). */
  released(): boolean { return this.at >= 0 && this.wasReleased; }
  /** The listen's time left in ms (0 when none). */
  remaining(now = this.clock()): number { return this.at < 0 ? 0 : Math.max(0, this.until - now); }
  /** The conflict's question, while it is asked. */
  question(): BindingQuestion | null { return this.asked; }
  /** A binding is being listened for and no question is asked, or the pass runs: the host's pad walker stands down. */
  capturing(): boolean { return (this.at >= 0 && !this.asked) || this.teachAt >= 0; }
  /** How far the hold toward a binding has come, 0-1 (LATER 380: the ring round the button). */
  holdProgress(now = this.clock()): number {
    if ((this.at < 0 && this.teachAt < 0) || (this.holdPhysical < 0 && !this.teachHeld)) return 0;
    return this.holdMs <= 0 ? 1 : Math.min(1, Math.max(0, (now - this.holdSince) / this.holdMs));
  }
  /** The physical button held toward a binding (-1 none): the ring is drawn round it. */
  holding(): number { return this.at >= 0 ? this.holdPhysical : -1; }
  /** The physical buttons down this frame on the pad read as the standard layout (none without one). */
  down(): number[] { return (this.input.view?.buttons ?? []).flatMap((b, i) => (buttonDown(b) ? [i] : [])); }
  /** The pass's step while it runs: its index, words, whether it may be skipped, the steps in all, the hold's progress. */
  teachState(now = this.clock()): { step: number; name: string; required: boolean; total: number; progress: number; waiting: boolean; taught: readonly boolean[] } | null {
    const s = this.teachAt >= 0 ? TEACH_STEPS[this.teachAt] : undefined;
    // Each step's own: taught (its source in the layout being built), else skipped or still to come.
    const l = this.teachLayout;
    const taught = TEACH_STEPS.map((x) => !!l && (x.kind === 'button' ? l.buttons[x.target] : l.axes[x.target]) != null);
    return s ? { step: this.teachAt, name: s.name, required: s.required, total: TEACH_STEPS.length, progress: this.holdProgress(now), waiting: this.teachWait, taught } : null;
  }

  /* ---------- the frame ---------- */

  /**
   * Reads the pads (the host's frame, before it draws the device list). Answers the chosen pad, raw. B251: a chosen pressure
   * pad that cannot be read gives way as it does for the game (`./setupPad` `GamePad.poll`, `pressureFallback`); a listen or
   * a pass ends when the pad read changes so, as it does on `select` -- its presses were the other pad's.
   */
  poll(pads: PadSource = this.pads): PadLike | null {
    const selection = pressureFallback(this.wanted, connectedPads(pads)) ?? this.wanted;
    if (this.input.selection !== selection) { this.stop(); this.input.select(selection); }
    this.input.poll(pads);
    return this.input.raw;
  }

  /** Advances a listen by one frame at `now` (after `poll`). */
  step(now: number): void {
    if (this.teachAt >= 0) { this.teachStep(now); return; }
    if (this.rawListen) { this.draftStep(now); return; }
    if (this.at < 0) { this.settleDraft(); return; }
    // BIND-COLUMN: a page feature's slot listens for a key with no pad (or none usable); a pad's press needs one.
    if (featureOfBind(this.at) && (!this.usable() || !this.input.view)) {
      if (!this.asked && now > this.until) this.finish('timeout');
      return;
    }
    if (!this.usable() || !this.input.view) { this.finish('disconnected'); return; }
    if (this.asked) return;
    const pad = this.input.view;
    if (pad.buttons[4] && pad.buttons[5] && buttonDown(pad.buttons[4]) && buttonDown(pad.buttons[5])) { this.finish('cancelled'); return; }
    if (now > this.until) { this.finish('timeout'); return; }
    const down = pad.buttons.map((b, i) => (buttonDown(b) ? i : -1)).filter((i) => i >= 0);
    if (!down.length && !this.wasReleased) {
      this.wasReleased = true;
      this.emit({ kind: 'released', action: this.at });
    }
    if (!this.wasReleased) return;
    if (this.slot === 1 || featureOfBind(this.at)) { this.slotStep(down, now); return; }
    // LATER 380 ("hold button style"): the one button held `holdMs` binds; a release, or a second button, starts over.
    if (down.length !== 1) { this.holdPhysical = -1; return; }
    const physical = down[0]!;
    if (physical !== this.holdPhysical) { this.holdPhysical = physical; this.holdSince = now; }
    if (now - this.holdSince < this.holdMs) return;
    this.holdPhysical = -1;
    const c = this.input.config;
    const bindListen = this.at === CROUCH_BIND || this.at === PRONE_BIND;
    // The batch review's F1: a bind would mask its button in the match, so it never takes one the menus need (Cross,
    // Circle, START, the d-pad: `MENU_REQUIRED`): refused, the listen kept for another button.
    const menu = bindListen ? c.bindings.findIndex((b, i) => b === physical && MENU_REQUIRED[i] !== undefined) : -1;
    if (menu >= 0) {
      const words = `${MENU_REQUIRED[menu]} must stay a menu button: Crouch and Prone cannot take Cross, Circle, START or the d-pad. Hold another button.`;
      this.wasReleased = false;
      this.emit({ kind: 'refused', question: { action: this.at, physical, occupied: menu, refused: words }, words });
      return;
    }
    // A bind's button held by the other bind asks; an action's it takes (masked). An action's held by another action
    // asks, as before; one held by a bind asks too (the batch review's F4: masked, the action would be dead in a match).
    const bindHolding = c.crouch === physical ? CROUCH_BIND : c.prone === physical ? PRONE_BIND : -1;
    const occupied = this.at === CROUCH_BIND ? (c.prone === physical ? PRONE_BIND : -1)
      : this.at === PRONE_BIND ? (c.crouch === physical ? CROUCH_BIND : -1)
        : ((i) => (i >= 0 ? i : bindHolding))(c.bindings.findIndex((b, i) => b === physical && i !== this.at));
    if (occupied >= 0) {
      this.asked = { action: this.at, physical, occupied, refused: null };
      this.emit({ kind: 'conflict', question: this.asked });
    } else this.bind(physical);
  }

  /** One frame: `poll` then `step`. */
  frame(now = this.clock(), pads: PadSource = this.pads): void { this.poll(pads); this.step(now); }

  /* ---------- the actions ---------- */

  /**
   * Listens for logical button `action`'s new binding in `slot` (BIND-COLUMN: 0 the primary, as ever; 1 the second);
   * refused (false) unless the pad reads as the standard layout -- but a page feature's slot (`FEATURE_BIND_BASE`), which
   * takes a key with no pad. Crouch and Prone have their primary only. While it listens the keyboard is the slot's too
   * (`./controllerInput` `boundKeys.capture`; `takeKey`), and no page feature's key bind fires (`bindHooks.listening`).
   */
  listen(action: number, slot: Slot = 0): boolean {
    if (this.teachAt >= 0) return false;
    // LATER 2019 half 2: a drafting pad's row listens for its raw input (a page feature's slot as ever: a key).
    if (!featureOfBind(action) && this.drafting()) return this.listenDraft(action, slot);
    if (!featureOfBind(action) && !this.usable()) return false;
    if (slot === 1 && (action === CROUCH_BIND || action === PRONE_BIND)) return false;
    this.at = action; this.slot = slot; this.wasReleased = false; this.until = this.clock() + LISTEN_MS; this.asked = null; this.holdPhysical = -1;
    this.slotMod = -1; this.pending = null;
    boundKeys.capture = this.takeKey;
    bindHooks.listening = true;
    this.emit({ kind: 'listen', action });
    return true;
  }

  /**
   * BIND-COLUMN: clears a row's slot (the hold of Escape or Circle on it, `./console/grammar`): a second slot or a page
   * feature's emptied, a primary left unbound (its key and its pad button), Crouch's or Prone's bind unbound. A menu
   * button's primary pad button (`MENU_REQUIRED`) is refused, in today's words (answered); null when cleared.
   */
  clearSlot(action: number, slot: Slot): string | null {
    // LATER 2019 half 2: a drafting row's primary empties its entry in the draft (no button is the menus' yet).
    if (!featureOfBind(action) && draftStepOf(action) && this.drafting()) {
      if (slot !== 0) return DRAFT_PRIMARY_ONLY_WORDS;
      this.setDraft(action, null);
      return null;
    }
    if (action < 16 && slot === 0 && MENU_REQUIRED[action] && !this.input.binds.primaryKeys[action]) return `${MENU_REQUIRED[action]} must stay bound: the menus need it.`;
    if (action === CROUCH_BIND || action === PRONE_BIND) { if (slot === 0) this.setBind(action, -1); }
    else this.setSlot(action, slot, null);
    this.emit({ kind: 'slot', action, slot });
    return null;
  }

  /** The conflict's answer. Cancel ends the listen; a refused Replace keeps the question (Swap or Cancel). */
  answer(r: Resolution): void {
    if (r === 'cancel') { this.finish('cancelled'); return; }
    const q = this.asked;
    if (!q) return;
    if (q.occupiedSlot !== undefined) {
      // BIND-COLUMN: a trigger another slot holds -- Swap gives that slot this one's old trigger, Replace empties it.
      const t = this.pending;
      if (!t) { this.finish('cancelled'); return; }
      if (r === 'swap' && q.swap === false) {
        q.refused = `${this.bindName(q.occupied)}'s slot cannot take ${this.slotName(q.action, q.slot ?? 0)}. Replace it, or cancel.`;
        this.emit({ kind: 'refused', question: q, words: q.refused });
        return;
      }
      this.setSlot(q.occupied, q.occupiedSlot, r === 'swap' ? this.slotTrigger(q.action, q.slot ?? 0) : null);
      this.commit(t);
      return;
    }
    if (q.action === CROUCH_BIND || q.action === PRONE_BIND) {
      // Between the two binds: Swap gives the other this one's button, Replace unbinds it.
      this.setBind(q.occupied, r === 'swap' ? this.bindOf(q.action) : -1, false);
      this.bind(q.physical);
      return;
    }
    if (q.occupied === CROUCH_BIND || q.occupied === PRONE_BIND) {
      // An action onto a bind's button: Swap gives the bind the action's old button, Replace unbinds the bind.
      this.setBind(q.occupied, r === 'swap' ? (this.input.config.bindings[q.action] ?? -1) : -1, false);
      this.bind(q.physical);
      return;
    }
    // Crouch or Prone sharing an action's button (SEPARATE's Prone on Triangle's) goes where that action goes: left behind,
    // it would mask the action that takes the button.
    const old = this.input.config.bindings[this.at] ?? -1;
    const sharing = [CROUCH_BIND, PRONE_BIND].map((id) => ({ id, on: this.bindOf(id) })).filter((b) => b.on >= 0);
    const out = resolveConflict(this.input.config.bindings, this.at, q.occupied, r);
    if (out.refused) { q.refused = out.refused; this.emit({ kind: 'refused', question: q, words: out.refused }); return; }
    this.input.config.bindings = out.bindings;
    for (const b of sharing) {
      if (b.on === q.physical) this.setBind(b.id, r === 'swap' ? old : -1, false);
      else if (b.on === old && r === 'swap') this.setBind(b.id, q.physical, false);
    }
    this.bind(q.physical);
  }

  /**
   * Cancels (the player's: a Cancel control, Circle). Escape cancels only through a development build's keymap, which maps
   * it to Circle (OT.R29); a release build does not read Escape while a slot listens (fix round 3, `takeKey`).
   */
  cancel(): void { this.finish('cancelled'); }

  /** The host stops a listen or the pass (hidden, closed); nothing when neither runs. */
  stop(): void { if (this.at >= 0 || this.teachAt >= 0) this.finish('idle'); }

  /** The window lost: a listen or the pass ends, and the pad is not read until it is back (`focus`). */
  blur(): void { if (this.at >= 0 || this.teachAt >= 0) this.finish('idle'); this.input.focus(false); }
  focus(): void { this.input.focus(true); }

  /** Chooses the device (`auto` or a pad's `index:id`) and keeps the choice. */
  select(key: string): void {
    this.finish('idle');
    this.wanted = key;
    this.input.select(key);
    this.store.save(PAD_SELECTION_KEY, key);
    this.emit({ kind: 'device' });
  }

  /**
   * Restore defaults: `defaultController()` under the chosen pad's profile. STM.R1 with the review's F1: in SEPARATE the
   * clone is made again (Prone on Triangle's button, Crouch unbound: STM.R1a), so a restore ends where entering SEPARATE
   * does -- on a pressure pad Crouch on the same button too (PS2P, `bindPressureCrouch`; LATER 663); a touchpad's Crouch
   * stays the mode change's alone (SEP-SHOW). In COMBINED Prone stays unbound. A browser adaptation (OT.R28).
   */
  restoreDefaults(): void {
    this.finish('idle');
    const layout = this.input.config.layout;       // a taught pad stays taught (LATER 380): its layout is no binding
    this.input.config = { ...defaultController(), ...(layout ? { layout } : {}) };
    this.input.save();
    if (controllerStanceMode() === 'separate') {
      this.input.cloneTriangleToProne();
      this.input.bindPressureCrouch();                         // PS2P: as `enterSeparate` (LATER 663)
    }
    // BIND-COLUMN (h59U9CLb's place): the second slots and the primary keys cleared with the rest (written only where the
    // profile holds a record), the not-carried extras kept (never dropped). The page features' binds are the page's: kept.
    if (this.input.hasStoredExtras()) this.input.saveBinds({ ...EMPTY_PAD_BINDS, notCarried: this.input.binds.notCarried });
    this.emit({ kind: 'restored' });
  }

  /** LATER 1962: one stick's dead zone, 0-0.4 (`parseController`'s range), under the profile; `deadZone` left as stored. */
  setDeadZone(side: PadStickSide, v: number): void {
    setPadZone(this.input.config, side, v);
    this.input.save();
    this.emit({ kind: 'config' });
  }
  /** LATER 1962: a dead-zone row's reset: both sticks to the default, under the profile. */
  resetDeadZones(): void {
    resetPadZones(this.input.config);
    this.input.save();
    this.emit({ kind: 'config' });
  }

  /** The Crouch bind's physical button (-1 unbound), under the profile. */
  setCrouch(v: number): void { this.setBind(CROUCH_BIND, v); }
  /** PP-5: the Prone bind's physical button (-1 unbound), under the profile. */
  setProne(v: number): void { this.setBind(PRONE_BIND, v); }
  /**
   * STM.R1: SEPARATE entered -- an unbound Prone takes Triangle's button (`ControllerInput.cloneTriangleToProne`), said.
   * SEP-SHOW: then a touchpad pad's unbound Crouch takes a free touchpad (`ControllerInput.bindTouchpadCrouch`, the
   * overlay's button read as it is kept). Answers whether Crouch was bound so (the caller's toast).
   */
  enterSeparate(): boolean {
    const cloned = this.input.cloneTriangleToProne();
    const pressure = this.input.bindPressureCrouch();          // PS2P: a pressure pad's Crouch on Prone's Triangle (light)
    const crouch = this.input.bindTouchpadCrouch(readOverlayButton());
    if (cloned || pressure || crouch) this.emit({ kind: 'config' });
    return crouch;
  }

  /** The stances bound to a button an action has too: the conflict's answers move them with it (`answer`). */
  stancesOn(physical: number): number[] { return [CROUCH_BIND, PRONE_BIND].filter((id) => this.bindOf(id) === physical); }

  private bindOf(id: number): number { return id === CROUCH_BIND ? this.input.config.crouch : this.input.config.prone; }
  private setBind(id: number, v: number, save = true): void {
    if (id === CROUCH_BIND) this.input.config.crouch = v; else this.input.config.prone = v;
    if (!save) return;
    this.input.save();
    this.emit({ kind: 'config' });
  }

  dispose(): void { this.releaseKeys(); this.subs.clear(); }

  /* ---------- LATER 380: the teach pass ---------- */

  /**
   * Teaches the chosen pad of another layout: each of `TEACH_STEPS` in turn waits for the pad let go, then the one input
   * held `holdMs` (a raw button, a trigger axis, a hat's direction; for a stick step, its axis), refusing one already
   * taught; the last step saves the layout under the pad's profile. False without such a pad, or while a listen runs.
   */
  teach(): boolean {
    const raw = this.input.raw;
    if (!raw || this.standard() || this.at >= 0) return false;
    // At rest every button is up; the axes as they lie now (a hat's rest is outside [-1, 1], a trigger's at one end).
    this.teachRest = { buttons: raw.buttons.map(() => ({ pressed: false, value: 0 })), axes: [...raw.axes] };
    // LATER 2019 half 2: an untaught pad's draft is where the pass starts -- its rows set are taught, the first step the
    // first unset one (`nextStep` passes over the rest it set).
    // The fresh review's SF-1: a pad that has a layout is taught again -- Skip then cancels and keeps that layout (`skipPass`).
    this.reteach = this.input.layout() !== null;
    const l = this.teachLayout = this.reteach ? emptyLayout() : this.draft();
    const first = TEACH_STEPS.findIndex((s) => entryOf(l, s) === null);
    if (first < 0) { this.saveLayout(l); this.teachLayout = null; this.teachRest = null; this.emit({ kind: 'taught' }); return true; }
    // A button still held from what began the pass is let go first; a pad at rest is listened to at once.
    this.teachAt = first; this.teachHeld = null; this.teachTap = null; this.teachWait = raw.buttons.some(buttonDown); this.teachIdle = this.clock();
    this.emit({ kind: 'teach', step: first });
    return true;
  }

  /** Next: passes the pass's step when it may be skipped (not the menus' buttons, the d-pad or the sticks). */
  skipStep(): boolean {
    const s = this.teachAt >= 0 ? TEACH_STEPS[this.teachAt] : undefined;
    if (!s || s.required) return false;
    this.nextStep();
    return true;
  }

  /**
   * LATER 2019 (R509 part B; a browser adaptation): Skip, on any step -- the whole pass left. Once every required step is
   * taught, what is taught is kept (the layout saved, as the pass's end saves it: the pad usable, the rest unbound);
   * before, nothing is saved and the pad is kept declined (`teachDeclined`), so the pass is not offered again for it.
   * On a re-teach of a pad that has a layout, Skip only cancels: that layout is kept as it was (SF-1). False when no pass runs.
   */
  skipPass(): boolean {
    if (this.teachAt < 0) return false;
    // The fresh review's SF-1: on a re-teach (the pad had a layout when the pass began) Skip cancels the pass and keeps the
    // old layout exactly -- config.layout and the stored profile untouched, no declined record, no draft; only a pass run
    // to its end replaces it (`nextStep`).
    if (this.reteach) { this.finish('cancelled'); return true; }
    const l = this.teachLayout!;
    if (requiredSet(l)) {
      this.teachAt = TEACH_STEPS.length - 1;
      this.nextStep();
      return true;
    }
    const raw = this.input.raw;
    if (raw) this.keep(teachDeclinedKey(raw), '1');           // SF-4: kept for the visit where storage refuses it
    // LATER 2019 half 2: what the pass taught is kept as the pad's draft (its rows then show it, and bind the rest).
    if (raw && TEACH_STEPS.some((s) => entryOf(l, s) !== null)) this.saveDraft(l);
    this.finish('cancelled');
    return true;
  }

  /** LATER 2019: the chosen pad's pass was skipped once (kept per pad profile, `TEACH_DECLINED_PREFIX`). */
  teachDeclined(): boolean {
    const raw = this.input.raw;
    return !!raw && this.recall(teachDeclinedKey(raw)) === '1';
  }

  /** SF-4 (and the delta review's S1): the page load's store, at module scope (`padVisit`), shared by every machine. */
  private readonly visit = padVisit;
  /** SF-4: `value` written under `key`, and kept for the visit when the store does not read it back (never a throw). */
  private keep(key: string, value: string): void {
    try { this.store.save(key, value); } catch { /* kept for the visit below */ }
    let back: string | null = null;
    try { back = this.store.read(key); } catch { back = null; }
    if (back === value) this.visit.delete(key); else this.visit.set(key, value);
  }
  /**
   * SF-4: this visit's value under `key` where one is kept, else the store's (never a throw). LATER 2206: the visit's
   * first -- `keep` holds a value for the visit only while the store does not read it back, so the visit's is the newer
   * (a write refused after one that landed leaves the older one in the store).
   */
  private recall(key: string): string | null {
    const kept = this.visit.get(key);
    if (kept !== undefined) return kept;
    try { return this.store.read(key); } catch { return null; }
  }

  /** SF-1: the pass under way began on a pad that already had a layout (taught, or built in). */
  private reteach = false;

  private nextStep(): void {
    // LATER 2019 half 2: a step already set (the draft the pass started from) is passed over.
    const l = this.teachLayout!;
    do this.teachAt++; while (this.teachAt < TEACH_STEPS.length && entryOf(l, TEACH_STEPS[this.teachAt]!) !== null);
    this.teachHeld = null; this.teachWait = true; this.teachTap = null;
    if (this.teachAt < TEACH_STEPS.length) { this.emit({ kind: 'teach', step: this.teachAt }); return; }
    this.saveLayout(l);
    this.teachAt = -1; this.teachLayout = null; this.teachRest = null;
    this.emit({ kind: 'taught' });
  }

  /**
   * A layout taught -- the pass's end, or (LATER 2019 half 2) a draft's eleven set: saved under the pad's profile, the one
   * way either writes it; the pad's draft cleared (written empty, where one was stored).
   */
  private saveLayout(layout: PadLayout): void {
    this.input.config = { ...this.input.config, layout };
    this.input.save();
    this.saveDraft(null);
  }

  /** LATER 380: L2 and R2 taught from a trigger's untouched 0 follow it to its true rest (`settledTrigger`); the ones moved. */
  private settleTriggers(layout: PadLayout, pad: Pick<PadLike, 'buttons' | 'axes'>): { axis: number; from: number }[] {
    const out: { axis: number; from: number }[] = [];
    layout.buttons.forEach((b, i) => {
      const settled = b && (i === 6 || i === 7) ? settledTrigger(b, pad) : null;
      if (settled && 'from' in settled) { layout.buttons[i] = settled; out.push(settled); }
    });
    return out;
  }

  /**
   * LATER 380's capture: the one raw input moved from `rest` -- a source for a button's step, a stick axis for a stick's --
   * held `holdMs` (null until then, and while none or more than one is moved). The pass and a drafting row read it.
   */
  private rawHeld(pad: Pick<PadLike, 'buttons' | 'axes'>, rest: Pick<PadLike, 'buttons' | 'axes'>, kind: TeachStep['kind'], now: number): RawSource | RawAxis | null {
    const found = kind === 'button' ? detectSource(pad, rest) : detectAxis(pad, rest);
    if (!found) { this.teachHeld = null; return null; }
    if (!this.teachHeld || !sameRaw(this.teachHeld, found)) { this.teachHeld = found; this.holdSince = now; }
    return now - this.holdSince < this.holdMs ? null : found;
  }

  /* ---------- LATER 2019 half 2: a declined pad's rows bind its raw inputs into a draft ---------- */

  /**
   * The chosen pad binds its rows into a draft: one of another layout, not taught (no layout of its own or built in),
   * whose pass was skipped (`teachDeclined`), no pass running.
   */
  drafting(): boolean { return this.teachAt < 0 && this.teachable() && !this.input.layout() && this.teachDeclined(); }

  /** The chosen pad's draft as stored (`TEACH_DRAFT_PREFIX`); empty when none, or unreadable (never a throw). */
  draft(): PadLayout {
    const raw = this.input.raw;
    let text: string | null = null;
    text = raw ? this.recall(teachDraftKey(raw)) : null;     // SF-4: this visit's where the store refused it
    if (!text) return emptyLayout();
    try { return parseLayout(JSON.parse(text)) ?? emptyLayout(); } catch { return emptyLayout(); }
  }

  /** A drafting row's raw input's words (`rawInputWords`), or null while it is unset. */
  draftWords(action: number): string | null {
    const s = draftStepOf(action);
    const r = s ? entryOf(this.draft(), s) : null;
    return r ? rawInputWords(r) : null;
  }

  /** The steps the menus need not yet set in the draft, by their names, in the pass's order. */
  draftMissing(): string[] {
    const l = this.draft();
    return TEACH_STEPS.filter((s) => s.required && entryOf(l, s) === null).map((s) => s.name);
  }

  /** The draft written (null, or nothing set: cleared where one is stored); a storage that refuses keeps this visit's. */
  private saveDraft(l: PadLayout | null): void {
    const raw = this.input.raw;
    if (!raw) return;
    const key = teachDraftKey(raw);
    const empty = !l || TEACH_STEPS.every((s) => entryOf(l, s) === null);
    if (!empty) { this.keep(key, JSON.stringify(l)); return; }  // SF-4: a store that refuses keeps this visit's
    this.visit.delete(key);
    try { if (this.store.read(key)) this.store.save(key, ''); } catch { /* Settings still work for this visit. */ }
  }

  /** A drafting row listened for: its primary only, its raw input captured as the pass captures it (`rawHeld`). */
  private listenDraft(action: number, slot: Slot): boolean {
    const raw = this.input.raw;
    if (slot !== 0 || !draftStepOf(action) || !raw) return false;
    this.at = action; this.slot = 0; this.wasReleased = false; this.until = this.clock() + LISTEN_MS; this.asked = null; this.holdPhysical = -1;
    this.slotMod = -1; this.pending = null; this.rawListen = true; this.teachHeld = null;
    // At rest every button is up; the axes as they lie now (as `teach`).
    this.teachRest = { buttons: raw.buttons.map(() => ({ pressed: false, value: 0 })), axes: [...raw.axes] };
    bindHooks.listening = true;                          // no page feature's key fires; the keyboard's Escape cancels
    this.emit({ kind: 'listen', action });
    return true;
  }

  /** One frame of a drafting row's listen: the pad let go, then the one raw input held `holdMs` set in the draft. */
  private draftStep(now: number): void {
    const pad = this.input.raw, rest = this.teachRest, s = draftStepOf(this.at);
    if (!pad || !rest || !s || !this.drafting()) { this.finish('disconnected'); return; }
    if (now > this.until) { this.finish('timeout'); return; }
    if (!this.wasReleased) {
      if (pad.buttons.some(buttonDown) || detectSource(pad, rest) !== null || detectAxis(pad, rest) !== null) return;
      this.wasReleased = true;
      this.emit({ kind: 'released', action: this.at });
      return;
    }
    const found = this.rawHeld(pad, rest, s.kind, now);
    if (found) this.setDraft(this.at, found);
  }

  /** A drafting pad's L2 / R2 in the draft follow the trigger to its true rest, as the pass's do (`settleTriggers`). */
  private settleDraft(): void {
    const pad = this.input.raw;
    if (!pad || !this.drafting()) return;
    const l = this.draft();
    if (this.settleTriggers(l, pad).length) this.saveDraft(l);
  }

  /**
   * A drafting row's entry set (or cleared, null): the raw input moved off any other row of its kind (the draft holds it
   * once), the listen over; the eleven set, the draft is the pad's layout (`saveLayout`, `taught`), else it is kept.
   */
  private setDraft(action: number, found: RawSource | RawAxis | null): void {
    const s = draftStepOf(action);
    if (!s) return;
    const l = this.draft();
    if (found && s.kind === 'button') l.buttons.forEach((b, i) => { if (b && sameSource(b, found as RawSource)) l.buttons[i] = null; });
    if (found && s.kind === 'axis') l.axes.forEach((a, i) => { if (a && a.axis === (found as RawAxis).axis) l.axes[i] = null; });
    if (s.kind === 'button') l.buttons[s.target] = found as RawSource | null; else l.axes[s.target] = found as RawAxis | null;
    if (this.rawListen && this.at === action) {
      this.at = -1; this.rawListen = false; this.teachRest = null; this.teachHeld = null;
      this.releaseKeys();
      this.input.reset();
    }
    if (found && requiredSet(l)) { this.saveLayout(l); this.emit({ kind: 'taught' }); return; }
    this.saveDraft(l);
    this.emit({ kind: 'drafted', action });
  }

  private teachStep(now: number): void {
    const pad = this.input.raw, layout = this.teachLayout!;
    let rest = this.teachRest!;
    if (!pad || this.standard()) { this.finish('disconnected'); return; }
    const s = TEACH_STEPS[this.teachAt]!;
    // A trigger taught from its untouched 0 rests at -1 once let go: its source and the pass's rest follow, so the pad
    // reads as let go and the trigger's travel spans its whole pull. L2 and R2 only (standard buttons 6, 7): a d-pad or
    // another button on a plain axis resting at 0 is pressed both ways, and its other direction is no settle (B178).
    for (const settled of this.settleTriggers(layout, pad)) {
      rest = this.teachRest = { ...rest, axes: rest.axes.map((v, a) => (a === settled.axis ? settled.from : v)) };
    }
    const moved = pad.buttons.some(buttonDown) || detectSource(pad, rest) !== null || detectAxis(pad, rest) !== null;
    if (moved) this.teachIdle = now;
    else if (now - this.teachIdle > TEACH_IDLE_MS_ADAPTATION) { this.finish('timeout'); return; }
    if (this.teachWait) { this.teachTap = null; if (!moved) this.teachWait = false; return; }
    // LATER 2019: the pad drives the pass itself -- a tap (let go before the hold) of the button taught as Circle is Skip,
    // on any step (`skipPass`); of the one taught as Cross, Next on a step that may be skipped. Read on a stick's step too.
    const press = detectSource(pad, rest), cross = layout.buttons[0], circle = layout.buttons[1];
    const tapping = !press ? null : circle && sameSource(press, circle) ? 'skip' : cross && sameSource(press, cross) ? 'next' : null;
    if (tapping) { if (this.teachTap !== tapping) { this.teachTap = tapping; this.teachTapSince = now; } }
    else {
      const was = this.teachTap;
      this.teachTap = null;
      if (was && !press && now - this.teachTapSince < this.holdMs) {
        if (was === 'skip') { this.skipPass(); return; }
        if (!s.required) { this.nextStep(); return; }
      }
    }
    const found = this.rawHeld(pad, rest, s.kind, now);
    if (!found) return;
    // Refused when already taught: the same raw input for another button, the same axis for another stick direction.
    const taken = s.kind === 'button'
      ? layout.buttons.findIndex((b) => b !== null && sameSource(b, found as RawSource))
      : layout.axes.findIndex((a) => a !== null && a.axis === (found as RawAxis).axis);
    if (taken >= 0) {
      const other = TEACH_STEPS.find((t) => t.kind === s.kind && t.target === taken)?.name ?? 'taught';
      const words = `That is already ${other}. Hold another ${s.kind === 'button' ? 'button' : 'stick direction'} for ${s.name}.`;
      this.teachHeld = null; this.teachWait = true;
      this.emit({ kind: 'refused', question: { action: -1, physical: -1, occupied: taken, refused: words }, words });
      return;
    }
    if (s.kind === 'button') layout.buttons[s.target] = found as RawSource;
    else layout.axes[s.target] = found as RawAxis;
    this.nextStep();
  }

  /**
   * BIND-COLUMN: one frame of a second slot's (or a page feature's) listen, the pad let go since it began: the first
   * button down alone is held toward the slot -- held the hold's time alone, it is the trigger; another pressed with it
   * and held the hold's time, the two are a combo (the first the modifier). Two at once, or the first let go, starts over.
   */
  private slotStep(down: number[], now: number): void {
    const mod = this.slotMod;
    if (mod >= 0 && down.includes(mod)) {
      const others = down.filter((b) => b !== mod);
      if (others.length > 1) { this.holdPhysical = -1; return; }
      const target = others.length ? others[0]! : mod;
      if (target !== this.holdPhysical) { this.holdPhysical = target; this.holdSince = now; }
      if (now - this.holdSince < this.holdMs) return;
      this.holdPhysical = -1;
      this.takePad(others.length ? { kind: 'combo', modifier: mod, button: target } : { kind: 'button', button: mod });
      return;
    }
    this.slotMod = down.length === 1 ? down[0]! : -1;
    if (this.slotMod < 0) { this.holdPhysical = -1; return; }
    this.holdPhysical = this.slotMod; this.holdSince = now;
    if (this.holdMs <= 0) { this.holdPhysical = -1; this.takePad({ kind: 'button', button: this.slotMod }); }
  }

  /** BIND-COLUMN: a pad trigger for the slot, refused as the match would skip it (h59U9CLb's rules), the listen kept. */
  private takePad(t: PadButtonTrigger | PadComboTrigger): void {
    // SF-3: a key-read page feature's slot takes no pad trigger (nothing would read it): refused, the listen kept.
    const f = featureOfBind(this.at);
    if (f && KEY_READ_FEATURES.has(f.id)) { this.wasReleased = false; this.slotMod = -1; this.refuse(KEY_READ_PAD_REFUSED_WORDS, t.button); return; }
    const { overlayButton, heldBinds } = this.input.extrasContext();
    const words = t.button === overlayButton || (t.kind === 'combo' && t.modifier === overlayButton) ? `${this.label(overlayButton)} opens the overlay: hold another button.`
      : t.kind === 'combo' && heldBinds.includes(t.modifier) ? `${this.label(t.modifier)} is a SEPARATE stance bind: it cannot be a modifier. Hold another.` : null;
    if (words) { this.wasReleased = false; this.slotMod = -1; this.refuse(words, t.button); return; }
    this.offer(t.kind === 'combo' && sameThumb(t.modifier, t.button) ? { ...t, warning: 'same-thumb' } : t);
  }

  /**
   * BIND-COLUMN, OT.R169: a key while a slot listens (`boundKeys.capture`) -- the first pressed takes it (answers true:
   * taken, the page hears it no further). Outside Open start menu, Escape is not read while a slot listens (answers false:
   * not taken, not prevented, the listen kept -- fix round 3, the controller's ruling, keeping MODAL-CLOSE's pin, OT.R62:
   * the screen listening for a button is no modal; a listen ends by L1 + R1, a bind or its timeout). A page feature's slot keeps the
   * key's modifiers and waits past a modifier alone; a game slot keeps the key alone. Enter takes only a second slot; a
   * menu button's primary (Cross, Circle, START, the d-pad) takes no key; Crouch and Prone take a pad button only.
   * While the conflict's question is asked the keys are the dialog's (false).
   */
  private readonly takeKey = (e: KeyboardEvent): boolean => {
    if (this.at < 0 || this.asked) return false;
    if (e.code === 'Escape' && (featureOfBind(this.at)?.id !== 'startMenu' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)) return false;
    if (e.repeat) return true;
    const feature = !!featureOfBind(this.at);
    if (this.at === CROUCH_BIND || this.at === PRONE_BIND) { this.refuse(`${this.bindName(this.at)} takes a controller button: hold one.`); return true; }
    if (!/^[A-Za-z0-9]{1,32}$/.test(e.code)) return true;
    if (feature && MODIFIER_CODES.includes(e.code)) return true;      // a chord waits for its key
    if (!feature && this.slot === 0 && (e.code === 'Enter' || e.code === 'NumpadEnter')) { this.refuse('Enter can take only the second slot: press another key.'); return true; }
    const menu = !feature && this.slot === 0 ? MENU_REQUIRED[this.at] : undefined;
    if (menu) { this.refuse(`${menu} must stay on a controller button: the menus need it. Put a key in its second slot.`); return true; }
    const t: KeyTrigger = { kind: 'key', code: e.code };
    if (feature) { if (e.ctrlKey) t.ctrl = true; if (e.shiftKey) t.shift = true; if (e.altKey) t.alt = true; if (e.metaKey) t.meta = true; }
    this.offer(t);
    return true;
  };

  /** A listen's refusal, said; the listen kept. */
  private refuse(words: string, physical = -1): void {
    this.emit({ kind: 'refused', question: { action: this.at, physical, occupied: -1, refused: words }, words });
  }

  /** BIND-COLUMN: the trigger for the listened slot -- asked about where another slot holds it (`holderOf`), else set. */
  private offer(t: Trigger): void {
    const hit = this.holderOf(t);
    if (!hit) { this.commit(t); return; }
    const old = this.slotTrigger(this.at, this.slot);
    // R538 (1): the other slot a key-read row's and the old trigger a pad's -- a swap would drop it there and a Replace unbind
    // the row: refused, said, the listen kept (both rows bound as they were).
    const held = featureOfBind(hit.action);
    if (held && KEY_READ_FEATURES.has(held.id) && old !== null && old.kind !== 'key') { this.refuse(keyReadSwapRefusedWords(held.name)); return; }
    this.pending = t;
    const swap = !(hit.slot === 0 && hit.action < 16 && old !== null && old.kind !== 'key')
      && !(old?.kind === 'key' && old.code === 'Escape' && held?.id !== 'startMenu');
    this.asked = { action: this.at, physical: t.kind === 'button' ? t.button : TRIGGER_TOKEN, occupied: hit.action, refused: null, slot: this.slot, occupiedSlot: hit.slot, swap };
    this.emit({ kind: 'conflict', question: this.asked });
  }

  /**
   * BIND-COLUMN: the other slot holding `t`: a key in any key slot (a primary's, a second's, a page feature's); a pad
   * trigger in another second slot or a page feature's -- never a primary's pad button, which a second slot's button may
   * share (h59U9CLb's double bind: the button keeps its own action as well).
   */
  private holderOf(t: Trigger): { action: number; slot: Slot } | null {
    const mine = (a: number, s: Slot): boolean => a === this.at && s === this.slot;
    const b = this.input.binds;
    for (let i = 0; i < 16; i++) {
      if (t.kind === 'key' && !mine(i, 0) && sameTrigger(b.primaryKeys[i] ?? null, t)) return { action: i, slot: 0 };
      if (!mine(i, 1) && sameTrigger(b.second[i] ?? null, t)) return { action: i, slot: 1 };
    }
    const f = this.features();
    for (let k = 0; k < PAGE_FEATURES.length; k++) {
      for (const s of [0, 1] as const) if (!mine(FEATURE_BIND_BASE + k, s) && sameTrigger(f[PAGE_FEATURES[k]!.id][s], t)) return { action: FEATURE_BIND_BASE + k, slot: s };
    }
    return null;
  }

  /** BIND-COLUMN: `t` set in the listened slot; the listen over, said. */
  private commit(t: Trigger): void {
    const action = this.at, slot = this.slot;
    this.setSlot(action, slot, t);
    this.at = -1; this.asked = null; this.slotMod = -1; this.pending = null;
    this.releaseKeys();
    this.input.reset();
    this.emit({ kind: 'slot', action, slot });
  }

  /**
   * BIND-COLUMN: a slot written -- a page feature's through `saveFeatureRow`; an action's second into
   * the profile's binds; an action's primary as a key (its pad button then -1) or a pad button (its key then none).
   */
  private setSlot(action: number, slot: Slot, t: Trigger | null): void {
    const f = featureOfBind(action);
    if (f) {
      // The delta review's S2: this row only; the others as stored, an absent one left absent (`featureRowRecord`), so the
      // damage report's yielded default -- a view of the profile's keys -- is never written into the record.
      const all = this.features();
      const row: [Trigger | null, Trigger | null] = [all[f.id][0], all[f.id][1]];
      row[slot] = t;
      saveFeatureRow(f.id, row);
      return;
    }
    const b = this.input.binds;
    const second = [...b.second], primaryKeys = [...b.primaryKeys];
    if (slot === 1) second[action] = t;
    else {
      primaryKeys[action] = t?.kind === 'key' ? t : null;
      this.input.config.bindings[action] = t?.kind === 'button' ? t.button : -1;
      this.input.save();
      this.emit({ kind: 'config' });
    }
    this.input.saveBinds({ second, primaryKeys, notCarried: b.notCarried });
  }

  /** The keyboard given back to the page once no slot listens. */
  private releaseKeys(): void {
    if (boundKeys.capture === this.takeKey) boundKeys.capture = null;
    bindHooks.listening = false;
  }

  private bind(physical: number): void {
    const action = this.at;
    if (action === CROUCH_BIND || action === PRONE_BIND) this.setBind(action, physical, false);
    else this.input.config.bindings[action] = physical;
    this.input.save();
    // BIND-COLUMN: a pad button in a primary that held a key: the key gives way (one trigger a slot).
    const keys = this.input.binds.primaryKeys;
    if (action < 16 && keys[action]) this.input.saveBinds({ ...this.input.binds, primaryKeys: keys.map((k, i) => (i === action ? null : k)) });
    this.at = -1; this.asked = null;
    this.releaseKeys();
    this.input.reset();
    this.emit({ kind: 'bound', action, physical });
  }

  private finish(why: BindingEnd): void {
    const action = this.at;
    this.at = -1; this.asked = null; this.holdPhysical = -1; this.slotMod = -1; this.pending = null;
    this.releaseKeys();
    this.teachAt = -1; this.teachLayout = null; this.teachRest = null; this.teachHeld = null; this.teachTap = null; this.rawListen = false;
    this.input.reset();
    this.emit({ kind: 'end', action, why });
  }
}
