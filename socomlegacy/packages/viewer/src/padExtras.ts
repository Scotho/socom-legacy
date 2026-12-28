import { PAD_BUTTON, PAD_PRESS, type Input, type PadFlag } from './gamepad';
import { OVERLAY_MAX_BUTTON } from './overlayButtonSetting';
import { readPreference, savePreference, SETUP_KEY } from './startupSettings';

/**
 * h59U9CLb: double binds and combo binds -- a **browser adaptation** (the original pad has no extra binds), off by
 * default: the game's pad reader (`./controllerInput` `ControllerInput`, the extras key below) loads them and the front
 * end's match applies them after its pad read (`./matchMount`). Pure: no DOM, no storage; `parsePadExtras` reads only the
 * string or object it is handed. It changes nothing a player without extras sees: nothing stored, the match's input is
 * today's (`test/padExtras.test.ts`, `test/padExtrasWiring.test.ts`).
 *
 * **The owner's rule** (Scotho, 2026-11-02, relayed by the controller): "when combo bound it will do the original action
 * then it will do what you tell it". Read with his answers to the scoping's questions (agent-mail
 * `handoffs/2026-11-02/binds-edge-cases-70.md`):
 * - Q1, **the same frame**: the button's own action (the player's bindings, untouched) and the added one on the same
 *   press, the added one ORed in after -- never a timed sequence (a sequence is a macro). Held only: the added action is
 *   held exactly while its trigger is; no timer, pulse, repeat or ordering in time (the fire mode's own .4 s hold stays
 *   the only repeat, `./fireModeInput`).
 * - Q2: any button can be a modifier, and keeps its own action (LT still swaps weapon on every combo press).
 * - Q3: any pair is allowed; a pair one thumb works (`sameThumb`) comes back with `warning: 'same-thumb'`, data only.
 * - Q4: extras target **actions** (`Input`'s lanes), not logical buttons, so they follow the presets and FIRE RATE's
 *   swap (`FUN_00592050` D:L451464-451467, applied to the pad before the lanes).
 *
 * **The buttons** are physical: the standard mapping's indices (`./gamepad` `PAD_BUTTON`, W3C Gamepad "Remapping"; 16
 * the centre button, 17 a PlayStation pad's touchpad, past it a pad's extras such as back paddles), read off the pad
 * before the player's bindings (`./controllerInput` `ControllerInput.view`), up to `OVERLAY_MAX_BUTTON` as a binding.
 *
 * **Where it goes** (the wiring's, not here): after `padInput` and before the lanes, so an added `fireMode` feeds the one
 * `FireModeInput.step` (never a second detector) and an added stance is `stance` / `prone` (never `StancePress`'s
 * pressure path); never while a menu is open.
 *
 * **The storage key** (`padExtrasKeyOf`): `s2u.startup.v1.pad.extras.<profile>` -- the setup store's pad prefix
 * (`./startupSettings` `SETUP_KEY`), one per pad profile, version 1, a key of its own so `parseController` is untouched
 * and a bad entry drops alone. The reader re-validates it at each load (storage is editable).
 */

/** The stored format's version. */
export const PAD_EXTRAS_VERSION = 1;

/** The pad profile prefix (`./controllerInput`'s profile keys, `s2u.startup.v1.pad.<id JSON>`) and the extras' beside it. */
const PROFILE_PREFIX = `${SETUP_KEY}.pad.`;
export const PAD_EXTRAS_PREFIX = `${SETUP_KEY}.pad.extras.`;
/** The extras key of a pad profile's key: `s2u.startup.v1.pad.<id JSON>` -> `s2u.startup.v1.pad.extras.<id JSON>`. */
export function padExtrasKeyOf(profileKey: string): string {
  return PAD_EXTRAS_PREFIX + (profileKey.startsWith(PROFILE_PREFIX) ? profileKey.slice(PROFILE_PREFIX.length) : profileKey);
}

/**
 * The actions an extra may add: the play set. Refused: the fly camera's (`boost`, `mode`), the actions of the buttons
 * the menus need or the d-pad (`action` on Cross, `boost` on Circle, `mode` on START, `zoom` / `zoomOut` / `leanLeft` /
 * `leanRight` on the d-pad: the brief's rule), the sticks, and anything not a lane (TeamCommand has none: the voice
 * reads its button by the preset).
 */
export const PAD_EXTRA_ACTIONS = [
  'jump', 'fire', 'fireMode', 'reload', 'swap1', 'swap2', 'inventory', 'scoreboard', 'stance', 'crouch', 'prone',
] as const satisfies readonly PadFlag[];
export type ExtraAction = (typeof PAD_EXTRA_ACTIONS)[number];

/** A same-thumb pair: allowed (Q3), flagged. */
export type ExtraWarning = 'same-thumb';

/** A double bind: `button` held also holds `action`. */
export interface DoubleBind { button: number; action: PadFlag }
/** A combo: `button` pressed while `modifier` is already held holds `action`, until either is let go. */
export interface ComboBind { modifier: number; button: number; action: PadFlag; warning?: ExtraWarning }
export interface PadExtras { readonly doubles: readonly DoubleBind[]; readonly combos: readonly ComboBind[] }

/** No extras: the default. */
export const EMPTY_PAD_EXTRAS: PadExtras = Object.freeze({ doubles: Object.freeze([]), combos: Object.freeze([]) }) as PadExtras;

/**
 * What validation needs of the page: the overlay's opening button (`./modern/overlay/binding` `readOverlayButton`), never
 * part of an extra; `heldBinds`, the physical buttons of the profile's SEPARATE Crouch and Prone binds (empty in
 * COMBINED, `./controllerInput` `poll`), never a modifier.
 */
export interface PadExtrasContext { overlayButton: number; heldBinds: readonly number[] }

/** Why an entry, or the whole store, was dropped. */
export type DropReason = 'version' | 'shape' | 'button' | 'action' | 'self' | 'overlay' | 'held-bind';
export interface PadExtrasParse { extras: PadExtras; dropped: { entry: unknown; reason: DropReason }[] }

const LEFT_THUMB: ReadonlySet<number> = new Set([PAD_BUTTON.L3, PAD_BUTTON.Up, PAD_BUTTON.Down, PAD_BUTTON.Left, PAD_BUTTON.Right]);
const RIGHT_THUMB: ReadonlySet<number> = new Set([PAD_BUTTON.R3, PAD_BUTTON.Cross, PAD_BUTTON.Circle, PAD_BUTTON.Square, PAD_BUTTON.Triangle]);

/**
 * Whether one thumb works both buttons on a standard pad: the left thumb's d-pad and L3, the right thumb's face buttons
 * and R3 (the scoping's edge case 3). The shoulders, the centre buttons and the extras are no thumb's here.
 */
export function sameThumb(a: number, b: number): boolean {
  return (LEFT_THUMB.has(a) && LEFT_THUMB.has(b)) || (RIGHT_THUMB.has(a) && RIGHT_THUMB.has(b));
}

const isButton = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= OVERLAY_MAX_BUTTON;
const isAction = (v: unknown): v is ExtraAction => typeof v === 'string' && (PAD_EXTRA_ACTIONS as readonly string[]).includes(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The stored extras (a JSON string or its object; `null` absent), validated: the whole store is refused only when it is
 * not an object of version 1; each entry is checked alone and a bad one is dropped with its reason, the rest kept in
 * order. A list that is not an array is empty.
 */
export function parsePadExtras(raw: unknown, ctx: PadExtrasContext): PadExtrasParse {
  if (raw === null || raw === undefined) return { extras: EMPTY_PAD_EXTRAS, dropped: [] };
  let v: unknown = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { v = undefined; } }
  if (!isRecord(v) || v.version !== PAD_EXTRAS_VERSION) return { extras: EMPTY_PAD_EXTRAS, dropped: [{ entry: raw, reason: 'version' }] };
  const dropped: PadExtrasParse['dropped'] = [];
  const doubles: DoubleBind[] = [], combos: ComboBind[] = [];
  const drop = (entry: unknown, reason: DropReason): void => { dropped.push({ entry, reason }); };
  for (const e of Array.isArray(v.doubles) ? v.doubles : []) {
    if (!isRecord(e)) { drop(e, 'shape'); continue; }
    if (!isButton(e.button)) { drop(e, 'button'); continue; }
    if (e.button === ctx.overlayButton) { drop(e, 'overlay'); continue; }
    if (!isAction(e.action)) { drop(e, 'action'); continue; }
    doubles.push({ button: e.button, action: e.action });
  }
  for (const e of Array.isArray(v.combos) ? v.combos : []) {
    if (!isRecord(e)) { drop(e, 'shape'); continue; }
    if (!isButton(e.modifier) || !isButton(e.button)) { drop(e, 'button'); continue; }
    if (e.modifier === e.button) { drop(e, 'self'); continue; }
    if (e.modifier === ctx.overlayButton || e.button === ctx.overlayButton) { drop(e, 'overlay'); continue; }
    if (ctx.heldBinds.includes(e.modifier)) { drop(e, 'held-bind'); continue; }
    if (!isAction(e.action)) { drop(e, 'action'); continue; }
    const c: ComboBind = { modifier: e.modifier, button: e.button, action: e.action };
    if (sameThumb(c.modifier, c.button)) c.warning = 'same-thumb';
    combos.push(c);
  }
  return { extras: { doubles, combos }, dropped };
}

/** A pad's buttons as down or not, as the reader reads a button (`pressed`, or a value of `PAD_PRESS` and over). */
export function physicalPressed(buttons: readonly { readonly pressed: boolean; readonly value: number }[]): boolean[] {
  return buttons.map((b) => b.pressed || b.value >= PAD_PRESS);
}

/**
 * The modifier state between frames: the physical buttons of the last frame and which combos are on. `reset` at the
 * flush, a blur and a pad change, so no modifier sticks: after it a held button is no fresh press (a combo waits for its
 * button to be let go and pressed again under the modifier).
 */
export class PadExtrasState {
  /** @internal the last frame's physical buttons. */
  last: readonly boolean[] = [];
  /** @internal the combos on, by their index in the extras. */
  on = new Set<number>();
  /** @internal set by `reset`: the next frame takes the pad as it is, every held button not a press. */
  fresh = true;
  reset(): void { this.last = []; this.on.clear(); this.fresh = true; }
}

/**
 * One frame: `input` (the pad's actions this frame, after the player's bindings) with the extras' actions ORed in, off
 * the physical buttons `pressed` (`physicalPressed`). A double bind's action is held while its button is; a combo's from
 * its button's press while its modifier was already down the frame before, until either is let go. While `menuOpen` the
 * input comes back untouched (the same object) and no combo is on after the menu until pressed afresh. Never mutates
 * `input`; empty extras give it back deep-equal.
 *
 * **An added stance is a press, never a hold** (the controller's default pending Scotho, 2026-11-02, after the same-frame
 * read found a held trigger read as a held Triangle -- prone): `stance` is down on the frame its trigger is pressed (a
 * double bind's button, a combo's coming on) and up after, so the stance button's machine (`./stanceButton`) reads one
 * tap per trigger press. A trigger held through a reset or a menu is no press. Every other added action is held.
 */
export function applyPadExtras(extras: PadExtras, input: Input, pressed: readonly boolean[], state: PadExtrasState, menuOpen: boolean): Input {
  const now = (b: number): boolean => pressed[b] === true;
  const was = (b: number): boolean => state.last[b] === true;
  const fresh = state.fresh || menuOpen;
  const comboPressed = new Set<number>();
  extras.combos.forEach((c, i) => {
    if (!now(c.button) || !now(c.modifier)) { state.on.delete(i); return; }
    // The press of the button, the modifier already down before it: never after a reset or under a menu, where a held
    // button is the pad as it was, not a press.
    if (!fresh && !was(c.button) && was(c.modifier)) { state.on.add(i); comboPressed.add(i); }
  });
  // The double binds' presses this frame, read before `last` moves on (an added stance acts on them alone).
  const pressedNow = (b: number): boolean => !fresh && now(b) && !was(b);
  const doublePressed = extras.doubles.map((d) => pressedNow(d.button));
  state.last = [...pressed];
  state.fresh = false;
  if (menuOpen) { state.on.clear(); return input; }
  if (extras.doubles.length === 0 && extras.combos.length === 0) return { ...input };
  const out: Input = { ...input };
  extras.doubles.forEach((d, i) => { if (d.action === 'stance' ? doublePressed[i] : now(d.button)) out[d.action] = true; });
  extras.combos.forEach((c, i) => { if (c.action === 'stance' ? comboPressed.has(i) : state.on.has(i)) out[c.action] = true; });
  // #702's review (Codex P2): an added stance is a stance source of its own -- never Triangle's action alone, whatever
  // the Prone button's `stanceOff` (OT.R107; `./gamepad` `stanceLane`), as `mergeInput` keeps an independent source's.
  if (out.stanceOff && (extras.doubles.some((d, i) => d.action === 'stance' && doublePressed[i]) || extras.combos.some((c, i) => c.action === 'stance' && comboPressed.has(i)))) out.stanceOff = false;
  return out;
}

/* ---------- BIND-COLUMN (OT.R169): the second column, keys in either slot, the page features' binds ---------- */

/**
 * BIND-COLUMN (product track; **a browser adaptation**, OT.R28: the original pad has no rebinding beyond its presets;
 * OT.R169, the owner, 2026-11-29: "get rid of our old extra binds ui and turn it into a new second column in the button
 * mapping UI ... Allow keyboard binds to all buttons now as well"). The extras above become what a row's **second slot**
 * writes: each logical button of Button mapping (`./startupSettings` `PAD_BUTTON_NAMES`, row `i`) has one more trigger --
 * a pad button, a held combo (modifier + button), or a keyboard key -- that holds the lanes that logical button holds in
 * the active map (`./gamepad` `padButtonLanes`: the presets and FIRE RATE's swap followed, Q4), ORed in after the pad's
 * own by `applyPadExtras` (Q1 the same frame, held exactly while the trigger is held, an added stance a press, no macro,
 * never under a menu). Either slot may hold a key (`KeyTrigger`): a key in the primary slot stands in for the row's pad
 * button. **OT.R169: no key drives a stick and no mouse button is bindable; game-action keys are read only while a
 * controller is read** (`applyPadBinds`' `pressed` null: the input untouched), so a keyboard alone never plays a match.
 * A slot feeds the game's lanes only, never a menu's buttons (a key in START's slot opens no START menu).
 *
 * **The record**: version 2 under today's key (`padExtrasKeyOf`, one per pad profile). A version 1 record (h59U9CLb's
 * extras) is migrated on read (`parsePadBinds`): each extra fills the second slot of the first logical button whose lanes
 * hold its action; one already filled, or an action no button holds (Crouch, Prone: SEPARATE's binds), is kept in the
 * record's `notCarried` and said once by the reader's caller -- never dropped. Keys are stored with the pad profile they
 * were made under (the screen binds nothing without a pad, and OT.R169 reads no game key without one).
 */
export const PAD_BINDS_VERSION = 2;
/** The logical buttons with two slots (Button mapping's action rows). */
export const PAD_BIND_ROWS = 16;

/** A pad button held (a second slot's double bind). */
export interface PadButtonTrigger { kind: 'button'; button: number }
/** A held combo: `button` pressed while `modifier` is already held, until either is let go. */
export interface PadComboTrigger { kind: 'combo'; modifier: number; button: number; warning?: ExtraWarning }
/** A keyboard key (`KeyboardEvent.code`); a page feature's may carry modifiers (Ctrl+Shift+S). Only Open start menu takes Escape. */
export interface KeyTrigger { kind: 'key'; code: string; ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }
export type Trigger = PadButtonTrigger | PadComboTrigger | KeyTrigger;

export interface PadBinds {
  /** Each logical button's second slot (null empty). */
  readonly second: readonly (Trigger | null)[];
  /** A key in a logical button's primary slot, in place of its pad button (null: the pad button, `config.bindings`). */
  readonly primaryKeys: readonly (KeyTrigger | null)[];
  /** Version 1 extras the migration could not place: kept, never applied, listed once. */
  readonly notCarried: readonly unknown[];
}
const emptyRow = <T>(): (T | null)[] => Array.from({ length: PAD_BIND_ROWS }, () => null);
export const EMPTY_PAD_BINDS: PadBinds = Object.freeze({ second: Object.freeze(emptyRow<Trigger>()), primaryKeys: Object.freeze(emptyRow<KeyTrigger>()), notCarried: Object.freeze([]) }) as PadBinds;

/** `migrated`: the text read was version 1; `notCarried`, what this migration kept aside (empty otherwise). */
export interface PadBindsParse { binds: PadBinds; migrated: boolean; notCarried: unknown[] }

/** A key code a slot may hold: `KeyboardEvent.code`'s form, never Escape (the unbind and back key). */
const isCode = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9]{1,32}$/.test(v) && v !== 'Escape';
/** A stored trigger, validated alone (null when it is not one). */
export function parseTrigger(v: unknown): Trigger | null {
  if (!isRecord(v)) return null;
  if (v.kind === 'button') return isButton(v.button) ? { kind: 'button', button: v.button } : null;
  if (v.kind === 'combo') {
    if (!isButton(v.modifier) || !isButton(v.button) || v.modifier === v.button) return null;
    const c: PadComboTrigger = { kind: 'combo', modifier: v.modifier, button: v.button };
    if (sameThumb(c.modifier, c.button)) c.warning = 'same-thumb';
    return c;
  }
  if (v.kind === 'key' && isCode(v.code)) {
    const k: KeyTrigger = { kind: 'key', code: v.code };
    for (const m of ['ctrl', 'shift', 'alt', 'meta'] as const) if (v[m] === true) k[m] = true;
    return k;
  }
  return null;
}
const plainTrigger = (t: Trigger | null): Trigger | null => {
  if (!t) return null;
  if (t.kind === 'combo') return { kind: 'combo', modifier: t.modifier, button: t.button };
  return { ...t };
};
/** Two triggers the same (a combo's warning aside). */
export function sameTrigger(a: Trigger | null, b: Trigger | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'button') return a.button === (b as PadButtonTrigger).button;
  if (a.kind === 'combo') return a.modifier === (b as PadComboTrigger).modifier && a.button === (b as PadComboTrigger).button;
  const k = b as KeyTrigger;
  return a.code === k.code && !!a.ctrl === !!k.ctrl && !!a.shift === !!k.shift && !!a.alt === !!k.alt && !!a.meta === !!k.meta;
}

/**
 * The stored binds (a JSON string or its object; null absent) for `lanesOf` (a logical button's lanes, the active map's
 * by the caller): version 2 read slot by slot (a bad slot empty, alone); version 1 migrated (above). Anything else empty.
 */
export function parsePadBinds(raw: unknown, lanesOf: (row: number) => readonly string[]): PadBindsParse {
  if (raw === null || raw === undefined) return { binds: EMPTY_PAD_BINDS, migrated: false, notCarried: [] };
  let v: unknown = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { v = undefined; } }
  if (!isRecord(v)) return { binds: EMPTY_PAD_BINDS, migrated: false, notCarried: [] };
  if (v.version === PAD_BINDS_VERSION) {
    const second = emptyRow<Trigger>(), primaryKeys = emptyRow<KeyTrigger>();
    const s = Array.isArray(v.second) ? v.second : [], k = Array.isArray(v.primaryKeys) ? v.primaryKeys : [];
    for (let i = 0; i < PAD_BIND_ROWS; i++) {
      second[i] = parseTrigger(s[i]);
      const key = parseTrigger(k[i]);
      primaryKeys[i] = key?.kind === 'key' ? key : null;
    }
    return { binds: { second, primaryKeys, notCarried: Array.isArray(v.notCarried) ? [...v.notCarried] : [] }, migrated: false, notCarried: [] };
  }
  if (v.version !== PAD_EXTRAS_VERSION) return { binds: EMPTY_PAD_BINDS, migrated: false, notCarried: [] };
  // Version 1: each entry as stored, in order (the doubles, then the combos); placed by its action, or kept.
  const second = emptyRow<Trigger>();
  const notCarried: unknown[] = [];
  const rowOf = (action: string): number => {
    for (let i = 0; i < PAD_BIND_ROWS; i++) if (lanesOf(i).includes(action)) return i;
    return -1;
  };
  const place = (entry: unknown, t: Trigger | null): void => {
    const row = isRecord(entry) && isAction(entry.action) ? rowOf(entry.action) : -1;
    if (!t || row < 0 || second[row]) { notCarried.push(entry); return; }
    second[row] = t;
  };
  for (const e of Array.isArray(v.doubles) ? v.doubles : []) place(e, isRecord(e) ? parseTrigger({ kind: 'button', button: e.button }) : null);
  for (const e of Array.isArray(v.combos) ? v.combos : []) place(e, isRecord(e) ? parseTrigger({ kind: 'combo', modifier: e.modifier, button: e.button }) : null);
  return { binds: { second, primaryKeys: emptyRow<KeyTrigger>(), notCarried }, migrated: true, notCarried };
}

/** The record's text, version 2 (the warnings are the reader's, not stored). */
export function padBindsRecord(b: PadBinds): string {
  return JSON.stringify({ version: PAD_BINDS_VERSION, second: b.second.map(plainTrigger), primaryKeys: b.primaryKeys.map(plainTrigger), notCarried: b.notCarried });
}

/** The first virtual button index a key takes in the extras' frame (past every pad button a binding names). */
const KEY_BUTTON_BASE = OVERLAY_MAX_BUTTON + 1;

/**
 * One frame: `input` with the binds ORed in -- each slot's trigger held holds its logical button's lanes (`lanesOf`),
 * through `applyPadExtras` (its rules and its `state`), a key as a virtual button past the pad's. `pressed`: the pad's
 * physical buttons (`physicalPressed`), **null without a controller read -- then `input` itself, keys and all (OT.R169)**.
 * `keyDown`: the bound-key reader's (`./controllerInput` `boundKeys`). A trigger on the overlay's opening button, or a
 * combo whose modifier is a SEPARATE stance bind's button (`ctx`), is skipped, kept in the record.
 */
export function applyPadBinds(b: PadBinds, input: Input, pressed: readonly boolean[] | null, keyDown: (code: string) => boolean, state: PadExtrasState, menuOpen: boolean, lanesOf: (row: number) => readonly string[], ctx: PadExtrasContext): Input {
  if (!pressed) { state.reset(); return input; }
  const doubles: DoubleBind[] = [], combos: ComboBind[] = [];
  const keys: string[] = [];
  const keyButton = (code: string): number => { let k = keys.indexOf(code); if (k < 0) { k = keys.length; keys.push(code); } return KEY_BUTTON_BASE + k; };
  const add = (t: Trigger | null, row: number): void => {
    if (!t) return;
    for (const lane of lanesOf(row) as readonly PadFlag[]) {
      if (t.kind === 'key') doubles.push({ button: keyButton(t.code), action: lane });
      else if (t.kind === 'button') { if (t.button !== ctx.overlayButton) doubles.push({ button: t.button, action: lane }); }
      else if (t.modifier !== ctx.overlayButton && t.button !== ctx.overlayButton && !ctx.heldBinds.includes(t.modifier)) combos.push({ modifier: t.modifier, button: t.button, action: lane });
    }
  };
  for (let i = 0; i < PAD_BIND_ROWS; i++) { add(b.primaryKeys[i] ?? null, i); add(b.second[i] ?? null, i); }
  if (doubles.length === 0 && combos.length === 0) { state.reset(); return input; }
  const all = [...pressed];
  while (all.length < KEY_BUTTON_BASE) all.push(false);
  for (const code of keys) all.push(keyDown(code));
  return applyPadExtras({ doubles, combos }, input, all, state, menuOpen);
}

/* ---------- the page features' binds ---------- */

/**
 * BIND-COLUMN (the owner, 2026-11-29: "And then add some binds for our arbitrary features like streamer mode in there"):
 * the binds screen's third group, "Page features" -- browser adaptations, nothing of the game -- each with the same two
 * slots. The acts are `./streamerMode`'s (the hotkey part). Streamer mode's row defaults to today's Ctrl+Shift+S
 * (`STREAMER_HOTKEY_ADAPTATION`), so nothing changes for a player who never opens the screen.
 */
export const PAGE_FEATURES = [
  { id: 'streamer', name: 'Streamer mode' },
  { id: 'mic', name: 'Microphone in game' },
  { id: 'nameTags', name: 'Name tags' },
  { id: 'clanTags', name: 'Clan tags in names' },
  { id: 'joinLeave', name: 'Join/leave lines' },
  { id: 'rangeReadout', name: 'Range readout' },
  // LATER 2020 (product track; browser adaptations, OT.R28 / OT.R169; MISSION OT.R192): four keys read by their own
  // listeners (`KEY_READ_FEATURES`), never toggled by `./streamerMode` `runFeatureBind`.
  { id: 'scoreboard', name: 'Show scoreboard' },
  { id: 'chatAll', name: 'Open text chat' },
  { id: 'chatTeam', name: 'Open team chat' },
  { id: 'damageReport', name: 'Damage report' },
  { id: 'startMenu', name: 'Open start menu' },
] as const;
export type PageFeature = (typeof PAGE_FEATURES)[number]['id'];
export type FeatureBinds = Readonly<Record<PageFeature, readonly [Trigger | null, Trigger | null]>>;
/** Browser-wide page binds. Older builds rewrite only the rows they know, so START has its own key. */
export const FEATURE_BINDS_KEY = `${PAD_EXTRAS_PREFIX}features`;
export const START_MENU_BINDS_KEY = `${PAD_EXTRAS_PREFIX}startMenu`;
export const FEATURE_BINDS_VERSION = 1;
export const FEATURE_DEFAULT_BINDS: FeatureBinds = {
  streamer: [{ kind: 'key', code: 'KeyS', ctrl: true, shift: true }, null],
  mic: [null, null], nameTags: [null, null], clanTags: [null, null], joinLeave: [null, null], rangeReadout: [null, null],
  // LATER 2020: the scoreboard held on Tab (`./scoreboardKeys`), the chat line opened on Enter or, with the team prefix
  // in, on Slash (`./roundTextLine`; the lobby's Enter, `./softKeyboardKeys`), the damage report on D while the board is
  // held in the report's window (`./damagePanel`; the default yields, `DAMAGE_REPORT_DEFAULT_YIELDS_ADAPTATION`).
  scoreboard: [{ kind: 'key', code: 'Tab' }, null],
  chatAll: [{ kind: 'key', code: 'Enter' }, null],
  chatTeam: [{ kind: 'key', code: 'Slash' }, null],
  damageReport: [{ kind: 'key', code: 'KeyD' }, null],
  startMenu: [{ kind: 'key', code: 'Escape' }, null],
};
/**
 * LATER 2020: the page features read by their own listeners -- the scoreboard's hold (`./scoreboardKeys`), the chat line's
 * openers (`./roundTextLine`, `./softKeyboardKeys`), the damage report's key (`./damagePanel`) -- never a toggle of the
 * feature listener (`./streamerMode` `runFeatureBind` says nothing for them, `featureOfKey` skips them). SF-3: they take a
 * key only -- a pad trigger is refused at the listen (`./padBinding`) and reads unbound from the record (`parseFeatureBinds`).
 */
export const KEY_READ_FEATURES: ReadonlySet<PageFeature> = new Set<PageFeature>(['scoreboard', 'chatAll', 'chatTeam', 'damageReport', 'startMenu']);

/** BXR-2 browser adaptation. Plain Escape is reserved everywhere except the page's Start row. */
function featureTrigger(id: PageFeature, value: unknown): Trigger | null {
  if (id === 'startMenu' && isRecord(value) && value.kind === 'key' && value.code === 'Escape'
    && !value.ctrl && !value.shift && !value.alt && !value.meta) return { kind: 'key', code: 'Escape' };
  return parseTrigger(value);
}

/**
 * DAMAGE_REPORT_DEFAULT_YIELDS_ADAPTATION (LATER 2020; a browser adaptation): the damage report's default D is not taken
 * from a player who already holds D -- in another page feature's slot, or in a key slot the caller hands in (`elsewhere`,
 * the pad profile's) -- while the record has no damage report entry of its own: the row reads unbound then. A D the
 * player set on the row is kept.
 */
export const DAMAGE_REPORT_DEFAULT_YIELDS_ADAPTATION = "the damage report's default D is unbound while another slot holds D" as const;

/** Only explicit rows. In particular [null, null] is a choice, not an absent row. */
function featureRows(raw: unknown): Partial<FeatureBinds> {
  let v: unknown = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { v = undefined; } }
  const slots = isRecord(v) && v.version === FEATURE_BINDS_VERSION && isRecord(v.slots) ? v.slots : {};
  const out: Partial<Record<PageFeature, FeatureBinds[PageFeature]>> = {};
  for (const { id } of PAGE_FEATURES) {
    const s = slots[id];
    if (!Array.isArray(s)) continue;
    const a = featureTrigger(id, s[0]), b = featureTrigger(id, s[1]);
    // The fresh review's SF-3: a key-read feature takes a key only; a pad trigger stored there (this batch's earlier
    // builds took one, which nothing read) reads unbound.
    out[id] = KEY_READ_FEATURES.has(id) ? [keyOnly(a), keyOnly(b)] : [a, b];
  }
  return out;
}

/** Apply defaults only after combining the saved rows, so the damage report yields to a D bound to START too. */
export function parseFeatureBinds(raw: unknown, elsewhere: readonly string[] = []): FeatureBinds {
  const slots = featureRows(raw);
  const out = { ...FEATURE_DEFAULT_BINDS, ...slots };
  if (!slots.damageReport) {
    const d = FEATURE_DEFAULT_BINDS.damageReport[0] as KeyTrigger;
    const held = elsewhere.includes(d.code) || PAGE_FEATURES.some(({ id }) => id !== 'damageReport' && out[id].some((t) => t?.kind === 'key' && t.code === d.code));
    if (held) out.damageReport = [null, null];
  }
  return out;
}
const keyOnly = (t: Trigger | null): Trigger | null => (t?.kind === 'key' ? t : null);
/** LATER 2020: a feature's key triggers, in slot order (a pad trigger left out). */
export function featureKeys(b: FeatureBinds, f: PageFeature): KeyTrigger[] {
  return b[f].filter((t): t is KeyTrigger => t?.kind === 'key');
}
/**
 * The fresh review's SF-2 (a browser adaptation): every key code a pad profile's binds hold -- each action's primary key and
 * its second slot's key -- the `elsewhere` the damage report's default yields to (`DAMAGE_REPORT_DEFAULT_YIELDS_ADAPTATION`).
 */
export function padBindsKeyCodes(b: PadBinds): string[] {
  return [...b.primaryKeys, ...b.second].flatMap((t) => (t?.kind === 'key' ? [t.code] : []));
}
/**
 * SF-2: the chosen pad profile's key codes (`padBindsKeyCodes`) as the pad reader last read them (`./controllerInput`
 * `ControllerInput` writes it at each read of the binds) -- data handed across with no import from here to the reader. The
 * stored binds' readers (`storedFeatureBinds`: the scoreboard's report key, the hint) yield the default D to it.
 */
export const profileKeys: { codes: readonly string[] } = { codes: [] };
export function featureBindsRecord(b: Partial<FeatureBinds>): string {
  const slots: Record<string, (Trigger | null)[]> = {};
  for (const { id } of PAGE_FEATURES) {
    const row = b[id];
    if (row) slots[id] = [plainTrigger(row[0]), plainTrigger(row[1])];
  }
  return JSON.stringify({ version: FEATURE_BINDS_VERSION, slots });
}
/**
 * The delta review of aa57ac6f9b, S2 (a browser adaptation): the record with one feature's row set -- every other row as
 * stored (`raw`), a row absent from it left absent, so a default (and the damage report's yield, a view) is never frozen
 * into the record by binding another row.
 */
export function featureRowRecord(raw: unknown, id: PageFeature, row: readonly [Trigger | null, Trigger | null]): string {
  return featureBindsRecord({ ...featureRows(raw), [id]: row });
}

/** BXR-2 browser adaptation. Controls files still carry one v1 record. Keep each stored part sparse. */
export function splitFeatureRecord(raw: string): { features: string; menu: string | null } {
  const { startMenu, ...features } = featureRows(raw);
  return { features: featureBindsRecord(features), menu: startMenu ? featureBindsRecord({ startMenu }) : null };
}
export function combinedFeatureRecord(raw: string | null, menu: string | null): string | null {
  if (menu === null) return raw;
  const row = featureRows(menu).startMenu;
  return row ? featureRowRecord(raw, 'startMenu', row) : raw;
}

function migrateInlineMenu(raw: string): string | null {
  const startMenu = featureRows(raw).startMenu;
  if (!startMenu) return null;
  savePreference(START_MENU_BINDS_KEY, featureBindsRecord({ startMenu }));
  return readPreference(START_MENU_BINDS_KEY);
}

/** Both inputs to the pad reader's per-frame cache. Copy an inline row on first read without risking its source. */
let lastFeatures: { raw: string | null; menu: string | null; combined: string | null } | undefined;
export function storedFeatureRecord(): string | null {
  const raw = readPreference(FEATURE_BINDS_KEY);
  let menu = readPreference(START_MENU_BINDS_KEY);
  if (lastFeatures && lastFeatures.raw === raw && lastFeatures.menu === menu) return lastFeatures.combined;
  if (menu === null && raw !== null) menu = migrateInlineMenu(raw);
  const combined = combinedFeatureRecord(raw, menu);
  lastFeatures = { raw, menu, combined };
  return combined;
}
export function storedFeatureBinds(elsewhere: readonly string[] = profileKeys.codes): FeatureBinds {
  return parseFeatureBinds(storedFeatureRecord(), elsewhere);
}
export function saveFeatureRow(id: PageFeature, row: FeatureBinds[PageFeature]): void {
  if (id === 'startMenu') savePreference(START_MENU_BINDS_KEY, featureBindsRecord({ startMenu: row }));
  else {
    const raw = readPreference(FEATURE_BINDS_KEY);
    // If the first copy was refused, retry on a binding edit, never once per frame.
    if (raw !== null && readPreference(START_MENU_BINDS_KEY) === null) migrateInlineMenu(raw);
    savePreference(FEATURE_BINDS_KEY, featureRowRecord(raw, id, row));
  }
}

/** A key event matches a key trigger: its code, and exactly its modifiers. */
export function keyMatches(t: KeyTrigger, e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): boolean {
  return e.code === t.code && e.ctrlKey === !!t.ctrl && e.shiftKey === !!t.shift && e.altKey === !!t.alt && e.metaKey === !!t.meta;
}
/**
 * LATER 2020: a HOLD's key down (the scoreboard's): its code, and Ctrl, Alt and Meta exactly; Shift free unless the
 * trigger carries it (Shift+Tab held showed the board before the bind, as Tab did).
 */
export function holdKeyMatches(t: KeyTrigger, e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): boolean {
  return e.code === t.code && e.ctrlKey === !!t.ctrl && e.altKey === !!t.alt && e.metaKey === !!t.meta && (!t.shift || e.shiftKey);
}
/** The modifier keys' codes: never a feature's key by themselves (a chord waits for its key); a game slot may take one. */
export const MODIFIER_CODES: readonly string[] = ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'];

const KEY_WORDS: Readonly<Record<string, string>> = {
  ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Left Alt',
  AltRight: 'Right Alt', MetaLeft: 'Left Meta', MetaRight: 'Right Meta', ArrowUp: 'Up Arrow', ArrowDown: 'Down Arrow',
  ArrowLeft: 'Left Arrow', ArrowRight: 'Right Arrow', CapsLock: 'Caps Lock',
};
/** A key's name: `KeyboardEvent.code` made readable ("Key F", "Space", "Left Shift", "Digit 1", "Numpad 5"). */
export function keyName(code: string): string {
  return KEY_WORDS[code] ?? code.replace(/^(Key|Digit|Numpad)(.+)$/, '$1 $2').replace(/([a-z])([A-Z])/g, '$1 $2');
}
/** A key trigger's name; a chord's key without "Key " or "Digit " ("Ctrl+Shift+S"). */
export function triggerName(t: KeyTrigger): string {
  const mods = [t.ctrl ? 'Ctrl' : '', t.alt ? 'Alt' : '', t.shift ? 'Shift' : '', t.meta ? 'Meta' : ''].filter(Boolean);
  if (!mods.length) return keyName(t.code);
  return [...mods, keyName(t.code).replace(/^(Key|Digit) /, '')].join('+');
}

/** LATER 2020: a key trigger as a hint's key cap -- its name in capitals, without "Key " or "Digit " ("[TAB]", "[D]"). */
export function keyCap(t: KeyTrigger): string {
  return `[${triggerName(t).replace(/^(Key|Digit) /, '').toUpperCase()}]`;
}

/**
 * The page's hooks between the binds' readers, with no import between them: `listening`, a slot's key listen under way on
 * Button mapping (`./padBinding`), when no feature bind fires (the key pressed is the slot's); `runFeature`, the page
 * features' act (`./streamerMode` sets it), which a pad trigger in a match fires (`./controllerInput`).
 */
export const bindHooks: { listening: boolean; runFeature: ((f: PageFeature) => void) | null } = { listening: false, runFeature: null };
