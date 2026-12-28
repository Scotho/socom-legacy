import { describe, expect, it } from 'vitest';
import { noInput, PAD_BUTTON, padButtonLanes, type Input } from '../src/gamepad';
import {
  applyPadBinds, EMPTY_PAD_BINDS, FEATURE_BINDS_KEY, FEATURE_DEFAULT_BINDS, PAD_BINDS_VERSION, PAD_EXTRAS_PREFIX, PAGE_FEATURES,
  PadExtrasState, featureBindsRecord, keyMatches, keyName, padBindsRecord, parseFeatureBinds, parsePadBinds, triggerName,
  featureKeys, holdKeyMatches, keyCap, KEY_READ_FEATURES,
  type PadBinds, type PadExtrasContext, type Trigger,
} from '../src/padExtras';
import { featureOfKey, runFeatureBind } from '../src/streamerMode';

/**
 * BIND-COLUMN (product track; a browser adaptation, OT.R28, OT.R169): the second column's pure core -- the per-profile
 * record's version 2 (each logical button's second slot, a key in either slot), the migration of today's version 1
 * extras into the second slots by action (the first into the slot, the rest kept and listed as not carried, never
 * dropped), the frame's apply (the slot's logical button's lanes ORed in after the pad's own, the extras' rules), and the
 * page features' binds (Streamer mode's Ctrl+Shift+S the default).
 */
const CTX: PadExtrasContext = { overlayButton: 16, heldBinds: [] };
const lanesOf = (row: number): readonly string[] => padButtonLanes(row);
const down = (...buttons: number[]): boolean[] => { const p = Array<boolean>(20).fill(false); for (const b of buttons) p[b] = true; return p; };
const R1 = PAD_BUTTON.R1, SQUARE = PAD_BUTTON.Square, L1 = PAD_BUTTON.L1, CROSS = PAD_BUTTON.Cross, TRIANGLE = PAD_BUTTON.Triangle;
const PADDLE = 18;
const binds = (second: Partial<Record<number, Trigger>>, keys: Partial<Record<number, Trigger>> = {}): PadBinds => ({
  second: Array.from({ length: 16 }, (_, i) => second[i] ?? null),
  primaryKeys: Array.from({ length: 16 }, (_, i) => (keys[i] as never) ?? null),
  notCarried: [],
});
const none = (): boolean => false;

describe('BIND-COLUMN: the record, version 2', () => {
  it('nothing stored is the empty record, not migrated; the key is the extras key of today (one per pad profile)', () => {
    const p = parsePadBinds(null, lanesOf);
    expect(p.binds).toEqual(EMPTY_PAD_BINDS);
    expect(p.migrated).toBe(false);
    expect(PAD_BINDS_VERSION).toBe(2);
    expect(FEATURE_BINDS_KEY.startsWith(PAD_EXTRAS_PREFIX)).toBe(true);
  });
  it('a record round-trips through its text; a bad slot reads empty, alone', () => {
    const b = binds({ [R1]: { kind: 'button', button: PADDLE }, [SQUARE]: { kind: 'combo', modifier: L1, button: SQUARE } }, { [L1]: { kind: 'key', code: 'KeyQ' } });
    const back = parsePadBinds(padBindsRecord(b), lanesOf);
    expect(back.binds.second[R1]).toEqual({ kind: 'button', button: PADDLE });
    expect(back.binds.second[SQUARE]).toEqual({ kind: 'combo', modifier: L1, button: SQUARE });
    expect(back.binds.primaryKeys[L1]).toEqual({ kind: 'key', code: 'KeyQ' });
    const raw = JSON.parse(padBindsRecord(b)) as { second: unknown[] };
    raw.second[R1] = { kind: 'button', button: 999 };
    expect(parsePadBinds(JSON.stringify(raw), lanesOf).binds.second[R1]).toBeNull();
    expect(parsePadBinds(JSON.stringify(raw), lanesOf).binds.second[SQUARE]).toEqual({ kind: 'combo', modifier: L1, button: SQUARE });
  });
  it('Escape is never a key of a slot (it is the unbind and back key)', () => {
    const raw = JSON.parse(padBindsRecord(binds({}, { [L1]: { kind: 'key', code: 'Escape' } }))) as Record<string, unknown>;
    expect(parsePadBinds(JSON.stringify(raw), lanesOf).binds.primaryKeys[L1]).toBeNull();
  });
});

describe('BIND-COLUMN: today\'s extras migrate into the second slots, by action; none dropped silently', () => {
  const v1 = {
    version: 1,
    doubles: [{ button: PADDLE, action: 'fire' }, { button: 19, action: 'fire' }, { button: PADDLE, action: 'crouch' }],
    combos: [{ modifier: L1, button: SQUARE, action: 'reload' }],
  };
  it('the first extra of an action fills the slot of the button that holds that action; the rest are kept as not carried', () => {
    const p = parsePadBinds(JSON.stringify(v1), lanesOf);
    expect(p.migrated).toBe(true);
    const fireRow = Array.from({ length: 16 }, (_, i) => i).find((i) => lanesOf(i).includes('fire'))!;
    const reloadRow = Array.from({ length: 16 }, (_, i) => i).find((i) => lanesOf(i).includes('reload'))!;
    expect(p.binds.second[fireRow]).toEqual({ kind: 'button', button: PADDLE });
    expect(p.binds.second[reloadRow]).toEqual({ kind: 'combo', modifier: L1, button: SQUARE });
    // The second Fire (its slot taken) and the Crouch (no logical button holds that lane) are kept, listed.
    expect(p.notCarried).toEqual([{ button: 19, action: 'fire' }, { button: PADDLE, action: 'crouch' }]);
    expect(p.binds.notCarried).toEqual(p.notCarried);
  });
  it('a migrated record written back reads as version 2, not migrated again, its not-carried list kept', () => {
    const p = parsePadBinds(JSON.stringify(v1), lanesOf);
    const again = parsePadBinds(padBindsRecord(p.binds), lanesOf);
    expect(again.migrated).toBe(false);
    expect(again.binds).toEqual(p.binds);
    expect(JSON.parse(padBindsRecord(p.binds)).version).toBe(2);
  });
  it('an unreadable version 1 entry is kept as not carried too', () => {
    const p = parsePadBinds(JSON.stringify({ version: 1, doubles: [{ button: 'x', action: 'fire' }], combos: [] }), lanesOf);
    expect(p.notCarried).toEqual([{ button: 'x', action: 'fire' }]);
  });
});

describe('BIND-COLUMN: the frame -- a slot holds its logical button\'s lanes, ORed in after the pad\'s own', () => {
  it('a second slot on R1 holds Fire while its button is held; the button keeps its own action', () => {
    const b = binds({ [R1]: { kind: 'button', button: SQUARE } });
    const state = new PadExtrasState();
    applyPadBinds(b, noInput(), down(), none, state, false, lanesOf, CTX);
    const out = applyPadBinds(b, { ...noInput(), jump: true }, down(SQUARE), none, state, false, lanesOf, CTX);
    expect(out.fire).toBe(true);
    expect(out.jump).toBe(true);
    expect(applyPadBinds(b, noInput(), down(), none, state, false, lanesOf, CTX).fire).toBe(false);
  });
  it('a combo holds its lanes from the button\'s press under the modifier, until either is let go', () => {
    const b = binds({ [R1]: { kind: 'combo', modifier: L1, button: SQUARE } });
    const state = new PadExtrasState();
    const f = (...d: number[]): Input => applyPadBinds(b, noInput(), down(...d), none, state, false, lanesOf, CTX);
    f();
    expect(f(L1).fire).toBe(false);
    expect(f(L1, SQUARE).fire).toBe(true);
    expect(f(SQUARE).fire).toBe(false);
  });
  it('a key in either slot holds its lanes while held -- only with a controller read (no pad: the input untouched)', () => {
    const b = binds({ [R1]: { kind: 'key', code: 'KeyF' } }, { [CROSS]: { kind: 'key', code: 'Space' } });
    const keys = new Set(['KeyF', 'Space']);
    const held = (c: string): boolean => keys.has(c);
    const state = new PadExtrasState();
    applyPadBinds(b, noInput(), down(), none, state, false, lanesOf, CTX);
    const out = applyPadBinds(b, noInput(), down(), held, state, false, lanesOf, CTX);
    expect(out.fire).toBe(true);
    for (const lane of lanesOf(CROSS)) expect(out[lane as keyof Input]).toBe(true);
    const base = noInput();
    expect(applyPadBinds(b, base, null, held, new PadExtrasState(), false, lanesOf, CTX)).toBe(base);   // OT.R169: no controller, no lane
  });
  it('under a menu nothing is added; the overlay\'s opening button is never a trigger', () => {
    const b = binds({ [R1]: { kind: 'button', button: 16 }, [TRIANGLE]: { kind: 'key', code: 'KeyT' } });
    const state = new PadExtrasState();
    const base = noInput();
    expect(applyPadBinds(b, base, down(16), () => true, state, true, lanesOf, CTX)).toBe(base);
    applyPadBinds(b, noInput(), down(), none, state, false, lanesOf, CTX);
    expect(applyPadBinds(b, noInput(), down(16), none, state, false, lanesOf, CTX).fire).toBe(false);
  });
});

describe('BIND-COLUMN: the page features\' binds', () => {
  it('Streamer mode\'s row defaults to Ctrl+Shift+S; every other feature to nothing; a cleared slot stays cleared', () => {
    expect(PAGE_FEATURES.map((f) => f.id)).toContain('streamer');
    expect(FEATURE_DEFAULT_BINDS.streamer[0]).toEqual({ kind: 'key', code: 'KeyS', ctrl: true, shift: true });
    const d = parseFeatureBinds(null);
    expect(d.streamer).toEqual([{ kind: 'key', code: 'KeyS', ctrl: true, shift: true }, null]);
    const cleared = parseFeatureBinds(featureBindsRecord({ ...d, streamer: [null, null] }));
    expect(cleared.streamer).toEqual([null, null]);
    const set = parseFeatureBinds(featureBindsRecord({ ...d, mic: [{ kind: 'key', code: 'KeyM' }, { kind: 'button', button: PADDLE }] }));
    expect(set.mic).toEqual([{ kind: 'key', code: 'KeyM' }, { kind: 'button', button: PADDLE }]);
  });
  it('a key trigger matches its code and exactly its modifiers', () => {
    const t = { kind: 'key', code: 'KeyS', ctrl: true, shift: true } as const;
    const e = (o: Partial<KeyboardEvent>) => ({ code: 'KeyS', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...o });
    expect(keyMatches(t, e({ ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(keyMatches(t, e({ ctrlKey: true }))).toBe(false);
    expect(keyMatches(t, e({ ctrlKey: true, shiftKey: true, altKey: true }))).toBe(false);
    expect(keyMatches({ kind: 'key', code: 'KeyM' }, e({ code: 'KeyM' }))).toBe(true);
  });
  it('a key\'s name is its code made readable', () => {
    expect(keyName('KeyF')).toBe('Key F');
    expect(keyName('Space')).toBe('Space');
    expect(keyName('ShiftLeft')).toBe('Left Shift');
    expect(keyName('ControlRight')).toBe('Right Ctrl');
    expect(keyName('Digit1')).toBe('Digit 1');
    expect(keyName('ArrowUp')).toBe('Up Arrow');
    expect(keyName('Numpad5')).toBe('Numpad 5');
    expect(keyName('Tab')).toBe('Tab');
    expect(triggerName({ kind: 'key', code: 'KeyS', ctrl: true, shift: true })).toBe('Ctrl+Shift+S');
  });
});

/**
 * LATER 2020 (PRODUCT track; browser adaptations, OT.R28 / OT.R169; MISSION OT.R192): four more page features -- show
 * scoreboard (Tab, a hold), open text chat (Enter), open team chat (Slash), the damage report (D while the board is held)
 * -- each read by its own listener (`./scoreboardKeys`, `./roundTextLine`, `./softKeyboardKeys`, `./damagePanel`), never
 * toggled by the feature listener (`./streamerMode` `runFeatureBind`).
 */
describe('LATER 2020: the page binds for the scoreboard, the chat and the damage report', () => {
  it('page feature defaults include Tab, Enter, Slash, D and Escape', () => {
    const ids = PAGE_FEATURES.map((f) => f.id);
    for (const id of ['scoreboard', 'chatAll', 'chatTeam', 'damageReport', 'startMenu'] as const) expect(ids).toContain(id);
    const d = parseFeatureBinds(null);
    expect(d.scoreboard).toEqual([{ kind: 'key', code: 'Tab' }, null]);
    expect(d.chatAll).toEqual([{ kind: 'key', code: 'Enter' }, null]);
    expect(d.chatTeam).toEqual([{ kind: 'key', code: 'Slash' }, null]);
    expect(d.damageReport).toEqual([{ kind: 'key', code: 'KeyD' }, null]);
    expect(d.startMenu).toEqual([{ kind: 'key', code: 'Escape' }, null]);
    expect(KEY_READ_FEATURES).toEqual(new Set(['scoreboard', 'chatAll', 'chatTeam', 'damageReport', 'startMenu']));
  });
  it('the damage report\'s default D yields (unbound) when another slot already holds D; a stored D stays', () => {
    const held = parseFeatureBinds(featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, mic: [{ kind: 'key', code: 'KeyD' }, null] }));
    expect(held.mic[0]).toEqual({ kind: 'key', code: 'KeyD' });
    // a record written before the feature existed (no damageReport in it) is the case the default yields in
    const old = JSON.parse(featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, mic: [{ kind: 'key', code: 'KeyD' }, null] })) as { slots: Record<string, unknown> };
    delete old.slots['damageReport'];
    expect(parseFeatureBinds(JSON.stringify(old)).damageReport).toEqual([null, null]);
    // the same record without the clash: the default D
    delete old.slots['mic'];
    expect(parseFeatureBinds(JSON.stringify(old)).damageReport).toEqual([{ kind: 'key', code: 'KeyD' }, null]);
    // a D held elsewhere -- the pad profile's key slots, handed in -- yields it too
    expect(parseFeatureBinds(null, ['KeyD']).damageReport).toEqual([null, null]);
    expect(parseFeatureBinds(null, ['KeyF']).damageReport).toEqual([{ kind: 'key', code: 'KeyD' }, null]);
  });
  it('featureKeys: a feature\'s key triggers in slot order; keyCap: the hint\'s key cap from the bound key', () => {
    const b = parseFeatureBinds(featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, chatTeam: [{ kind: 'button', button: 3 }, { kind: 'key', code: 'KeyT' }] }));
    expect(featureKeys(b, 'chatTeam')).toEqual([{ kind: 'key', code: 'KeyT' }]);
    expect(featureKeys(b, 'scoreboard')).toEqual([{ kind: 'key', code: 'Tab' }]);
    expect(keyCap({ kind: 'key', code: 'Tab' })).toBe('[TAB]');
    expect(keyCap({ kind: 'key', code: 'KeyD' })).toBe('[D]');
    expect(keyCap({ kind: 'key', code: 'Digit4' })).toBe('[4]');
    expect(keyCap({ kind: 'key', code: 'KeyS', ctrl: true, shift: true })).toBe('[CTRL+SHIFT+S]');
  });
  it('a held hold\'s match: the code and Ctrl / Alt / Meta exactly; Shift free unless bound', () => {
    const e = (o: Partial<KeyboardEvent>) => ({ code: 'Tab', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...o });
    expect(holdKeyMatches({ kind: 'key', code: 'Tab' }, e({}))).toBe(true);
    expect(holdKeyMatches({ kind: 'key', code: 'Tab' }, e({ shiftKey: true }))).toBe(true);
    expect(holdKeyMatches({ kind: 'key', code: 'Tab' }, e({ ctrlKey: true }))).toBe(false);
    expect(holdKeyMatches({ kind: 'key', code: 'Tab', shift: true }, e({}))).toBe(false);
    expect(holdKeyMatches({ kind: 'key', code: 'Tab' }, e({ code: 'KeyT' }))).toBe(false);
  });
  it('the feature listener never toggles one of them: runFeatureBind says nothing and changes nothing; featureOfKey skips them', () => {
    const store = new Map<string, string>();
    const settings = { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => { store.set(k, v); } } as unknown as Parameters<typeof runFeatureBind>[1];
    for (const f of ['scoreboard', 'chatAll', 'chatTeam', 'damageReport', 'startMenu'] as const) expect(runFeatureBind(f, settings)).toBe('');
    expect([...store.keys()]).toEqual([]);
    const ev = (code: string) => ({ code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false });
    for (const code of ['Tab', 'Enter', 'Slash', 'KeyD']) expect(featureOfKey(ev(code), settings), code).toBeNull();
  });
});
