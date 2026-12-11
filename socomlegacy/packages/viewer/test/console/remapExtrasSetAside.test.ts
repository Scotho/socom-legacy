// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { padInput } from '../../src/gamepad';
import { PadBinding } from '../../src/padBinding';
import { padBindsRecord, padExtrasKeyOf, parsePadBinds, type PadBinds } from '../../src/padExtras';
import { GamePad } from '../../src/setupPad';
import { SETUP_KEY, STANCE_MODE_KEY, defaultController, setControllerStanceMode } from '../../src/startupSettings';

/**
 * SEP-ROWS's settings-loss check (the owner, 2026-11-11: "don't lose existing settings"), as BIND-COLUMN keeps it (a
 * browser adaptation, OT.R28, OT.R169; product track): a second slot's combo whose modifier is SEPARATE's Prone button
 * is skipped by the match only while SEPARATE holds that button -- it stays in the record through any other slot's
 * change and Restore defaults' neighbours, and acts again in COMBINED. (h59U9CLb's set-aside list is gone: version 2
 * keeps every slot whatever the mode.)
 */
const pad = () => ({
  index: 0, id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', connected: true, mapping: 'standard', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;
const profileKey = (p: Pad): string => `${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, p.buttons.length, p.axes.length])}`;
const TRIANGLE = 3, SQUARE = 2, R1 = 5, L1 = 4;
const press = (p: Pad, ...down: number[]): void => { p.buttons.forEach((b, i) => { b.pressed = down.includes(i); b.value = b.pressed ? 1 : 0; }); };
const binds = (second: Partial<Record<number, PadBinds['second'][number]>>): PadBinds => ({
  second: Array.from({ length: 16 }, (_, i) => second[i] ?? null), primaryKeys: Array.from({ length: 16 }, () => null), notCarried: [],
});

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

function seed(p: Pad): void {
  localStorage.setItem(STANCE_MODE_KEY, 'separate');
  localStorage.setItem(profileKey(p), JSON.stringify({ ...defaultController(), prone: TRIANGLE }));
  localStorage.setItem(padExtrasKeyOf(profileKey(p)), padBindsRecord(binds({
    [R1]: { kind: 'combo', modifier: TRIANGLE, button: SQUARE },
    [L1]: { kind: 'button', button: 16 },
  })));
}

describe('SEP-ROWS kept by BIND-COLUMN: a held-bind modifier\'s combo is never lost', () => {
  it('another slot cleared in SEPARATE leaves it in the record; COMBINED reads it again and it acts', () => {
    const p = pad();
    seed(p);
    const m = new PadBinding({ pads: { getGamepads: () => [p] }, now: () => 0, holdMs: 0 });
    m.frame(0);
    expect(m.clearSlot(L1, 1)).toBeNull();
    const kept = parsePadBinds(localStorage.getItem(padExtrasKeyOf(profileKey(p))), () => []).binds;
    expect(kept.second[R1]).toMatchObject({ kind: 'combo', modifier: TRIANGLE, button: SQUARE });   // one thumb: its warning read with it
    expect(kept.second[L1]).toBeNull();
    const g = new GamePad({ waitForRest: false });
    const src = { getGamepads: () => [p] };
    const frame = (): boolean => g.extras(padInput(g.poll(src)), false).fire;
    press(p); frame();
    press(p, TRIANGLE); frame();
    press(p, TRIANGLE, SQUARE);
    expect(frame()).toBe(false);                            // SEPARATE: Triangle is Prone's -- the combo skipped
    setControllerStanceMode('pop');
    press(p); frame();
    press(p, TRIANGLE); frame();
    press(p, TRIANGLE, SQUARE);
    expect(frame()).toBe(true);                             // COMBINED: the same record, the combo acts
  });
});
