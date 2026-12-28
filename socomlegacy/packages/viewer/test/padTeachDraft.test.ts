// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PadBinding, STICK_BIND_BASE, resetPadVisit, TEACH_DRAFT_PREFIX, teachDeclinedKey, teachDraftKey, type BindingEvent, type PadBindingStore } from '../src/padBinding';
import { HOLD_TO_BIND_MS_ADAPTATION, TEACH_STEPS } from '../src/padLayout';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { SETUP_KEY, parseController, readPreference, savePreference } from '../src/startupSettings';

/**
 * LATER 2019 (R509 part B, half 2 -- the owner's choice "bind rows directly"; the main controller's R523, a draft key;
 * product track, a browser adaptation, OT.R28 -- nothing of the game): after Skip, an unrecognised pad's rows bind its RAW
 * buttons directly, in any order -- a row's primary teaches the standard button its default binding sits on, a stick row
 * a stick direction. What is bound so far is a DRAFT kept per pad profile under its own key (it survives a reload); it
 * becomes the pad's layout only once the eleven buttons the menus need (`TEACH_STEPS`' required: Cross, Circle, START,
 * the d-pad, both sticks) are set, written as a completed teach pass writes it, and the draft cleared. Never half-made.
 */
const HAT_REST = 3.2857;
const HAT = [-1, -1 + 2 / 7, -1 + 4 / 7, -1 + 6 / 7, -1 + 8 / 7, -1 + 10 / 7, -1 + 12 / 7, 1];
const ODD = 'Twin USB Joystick (Vendor: 0810 Product: 0001)';
const adapter = (index = 0, id = ODD) => ({
  index, id, connected: true, mapping: '',
  axes: [0, 0, 0, 0, 0, 0, HAT_REST], buttons: Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })),
});
type Pad = ReturnType<typeof adapter>;
type Input = { buttons?: number[]; axes?: Record<number, number> };
const set = (p: Pad, o: Input = {}): void => {
  p.buttons.forEach((b, i) => { b.pressed = (o.buttons ?? []).includes(i); b.value = b.pressed ? 1 : 0; });
  p.axes = [0, 0, 0, 0, 0, 0, HAT_REST].map((v, i) => o.axes?.[i] ?? v);
};
const profileKey = (): string | null => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).find((k) => k.startsWith(`${SETUP_KEY}.pad.[`)) ?? null;
const profileText = (): string | null => { const k = profileKey(); return k ? localStorage.getItem(k) : null; };
const profile = (): ReturnType<typeof parseController> | null => { const t = profileText(); return t === null ? null : parseController(t); };

/** Each step's raw input on the adapter (as `./padTeachWizard.test.ts`'s pass). */
const INPUT: Record<string, Input> = {
  Cross: { buttons: [2] }, Circle: { buttons: [1] }, START: { buttons: [9] },
  'D-pad up': { axes: { 6: HAT[0]! } }, 'D-pad down': { axes: { 6: HAT[4]! } }, 'D-pad left': { axes: { 6: HAT[6]! } }, 'D-pad right': { axes: { 6: HAT[2]! } },
  'Left stick right': { axes: { 0: 1 } }, 'Left stick down': { axes: { 1: 1 } }, 'Right stick right': { axes: { 3: 1 } }, 'Right stick down': { axes: { 2: -1 } },
  Square: { buttons: [3] }, Triangle: { buttons: [0] },
};
/** The row that binds each required step: an action's (the standard button its default binding sits on) or a stick's. */
const ROW: Record<string, number> = {
  Cross: 0, Circle: 1, START: 9, 'D-pad up': 12, 'D-pad down': 13, 'D-pad left': 14, 'D-pad right': 15,
  'Left stick right': STICK_BIND_BASE + 0, 'Left stick down': STICK_BIND_BASE + 1, 'Right stick right': STICK_BIND_BASE + 2, 'Right stick down': STICK_BIND_BASE + 3,
  Square: 2, Triangle: 3,
};
const REQUIRED = TEACH_STEPS.filter((s) => s.required).map((s) => s.name);

function rig(pads: Pad[], start = 10_000, store?: PadBindingStore) {
  let t = start;
  const b = new PadBinding({ pads: { getGamepads: () => pads }, now: () => t, ...(store ? { store } : {}) });
  const events: BindingEvent[] = [];
  b.onChange((e) => { events.push(e); });
  const hold = (o: Input, ms: number): void => { for (let e = 0; e < ms; e += 16) { set(pads[0]!, o); b.frame(t += 16); } };
  const rest = (): void => hold({}, 64);
  /** A row's primary listened for, then the raw input held until it binds. */
  const bindRow = (name: string, row = ROW[name]!): boolean => {
    rest();
    const ok = b.listen(row, 0);
    rest();
    hold(INPUT[name]!, HOLD_TO_BIND_MS_ADAPTATION + 32);
    rest();
    return ok;
  };
  return { b, events, hold, rest, bindRow, kinds: () => events.map((e) => e.kind) };
}
/** A rig whose pad's pass was skipped once (the declined record, as half 1 keeps it). */
function declined(start = 10_000, store?: PadBindingStore) {
  const p = adapter();
  localStorage.setItem(teachDeclinedKey(p), '1');
  const r = rig([p], start, store);
  r.rest();
  return r;
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('a declined pad binds its rows directly', () => {
  it('a declined untaught pad drafts; one not declined, a standard pad and no pad do not', () => {
    const r = declined();
    expect(r.b.usable()).toBe(false);
    expect(r.b.drafting()).toBe(true);
    const fresh = rig([adapter(0, 'Generic USB Gamepad (Vendor: 0079 Product: 0006)')], 50_000);
    fresh.rest();
    expect(fresh.b.drafting(), 'not declined: the pass is offered instead').toBe(false);
    expect(fresh.b.listen(0, 0)).toBe(false);
    const std = rig([{ ...adapter(0, 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), mapping: 'standard' }], 90_000);
    std.rest();
    expect(std.b.drafting()).toBe(false);
    expect(new PadBinding({ pads: { getGamepads: () => [] } }).drafting()).toBe(false);
  });

  it('a row\'s primary captures the raw press into the draft: the standard button its default binding sits on', () => {
    const r = declined();
    expect(r.bindRow('Cross')).toBe(true);
    expect(r.b.draft().buttons[0]).toEqual({ button: 2 });
    expect(r.b.draftWords(0)).toBe('Button 3');
    expect(r.events.some((e) => e.kind === 'drafted' && e.action === 0)).toBe(true);
    expect(r.b.listening()).toBe(-1);
    // the d-pad's rows take a hat's direction; a stick's row a stick axis
    r.bindRow('D-pad left');
    expect(r.b.draft().buttons[14]).toMatchObject({ axis: 6, hat: true });
    r.bindRow('Right stick down');
    expect(r.b.draft().axes[3]).toEqual({ axis: 2, invert: true });
    expect(r.b.draftWords(STICK_BIND_BASE + 3)).toMatch(/Axis 3/);
    expect(r.b.bindName(STICK_BIND_BASE + 3)).toBe('Right stick down');
  });

  it('the second slot, Crouch and Prone do not listen on a drafting pad (the primary teaches the button)', () => {
    const r = declined();
    expect(r.b.listen(0, 1)).toBe(false);
    expect(r.b.listen(16, 0)).toBe(false);
    expect(r.b.listen(STICK_BIND_BASE + 1, 0)).toBe(true);
  });

  it('the draft survives a fresh machine on the same store (a reload)', () => {
    const r = declined();
    r.bindRow('Cross');
    r.bindRow('Left stick right');
    const again = rig([adapter()], 70_000);
    again.rest();
    expect(again.b.drafting()).toBe(true);
    expect(again.b.draft().buttons[0]).toEqual({ button: 2 });
    expect(again.b.draft().axes[0]).toEqual({ axis: 0, invert: false });
    expect(localStorage.getItem(teachDraftKey(adapter()))).not.toBeNull();
  });

  it('config.layout is untouched -- the profile byte for byte -- until the eleven are set; then promoted and the draft cleared', () => {
    const r = declined();
    r.b.setDeadZone('left', 0.2);                                         // a profile stored before any row is bound
    const before = profileText();
    expect(before).not.toBeNull();
    for (const name of REQUIRED.slice(0, -1)) {
      r.bindRow(name);
      expect(profileText(), name).toBe(before);
      expect(r.b.usable()).toBe(false);
    }
    expect(r.kinds()).not.toContain('taught');
    r.bindRow(REQUIRED.at(-1)!);
    expect(r.kinds()).toContain('taught');
    expect(profile()!.layout!.buttons[0]).toEqual({ button: 2 });
    expect(profile()!.layout!.axes[3]).toEqual({ axis: 2, invert: true });
    expect(profile()!.layout!.buttons[2], 'an optional button not bound stays unbound').toBeNull();
    expect(r.b.usable()).toBe(true);
    expect(r.b.drafting()).toBe(false);
    expect(localStorage.getItem(teachDraftKey(adapter())) || null, 'the draft key cleared').toBeNull();
  });

  it('promotion writes the profile exactly as a completed teach pass does', () => {
    const r = declined();
    for (const name of [...REQUIRED].reverse()) r.bindRow(name);         // any order
    const drafted = profileText();
    localStorage.clear();
    const p = rig([adapter()], 90_000);
    p.rest();
    p.b.teach();
    for (const s of TEACH_STEPS.filter((x) => x.required)) { p.rest(); p.hold(INPUT[s.name]!, HOLD_TO_BIND_MS_ADAPTATION + 32); }
    p.rest();
    p.b.skipPass();                                                       // the required steps taught: kept, as the pass's end
    expect(drafted).toBe(profileText());
  });

  it('after promotion an optional button is bound by its row the ordinary way (a standard button)', () => {
    const r = declined();
    for (const name of REQUIRED) r.bindRow(name);
    expect(r.b.listen(2, 0)).toBe(true);
    expect(r.b.drafting()).toBe(false);
    r.b.cancel();
  });
});

describe('the draft holds each raw input once, and a row can be cleared', () => {
  it('a raw button bound to a second row moves to it', () => {
    const r = declined();
    r.bindRow('Cross');
    expect(r.b.draft().buttons[0]).toEqual({ button: 2 });
    r.bindRow('Cross', ROW['Square']);                                   // the same raw button on Square's row
    expect(r.b.draft().buttons[2]).toEqual({ button: 2 });
    expect(r.b.draft().buttons[0], 'moved, not held twice').toBeNull();
    r.bindRow('Left stick right');
    r.bindRow('Left stick right', STICK_BIND_BASE + 1);                  // the same stick axis on another stick row
    expect(r.b.draft().axes[1]).toEqual({ axis: 0, invert: false });
    expect(r.b.draft().axes[0]).toBeNull();
  });

  it('clearSlot clears a row in the draft (a menu button too: nothing is the menus\' yet)', () => {
    const r = declined();
    r.bindRow('Cross');
    r.bindRow('Left stick right');
    expect(r.b.clearSlot(0, 0)).toBeNull();
    expect(r.b.draft().buttons[0]).toBeNull();
    expect(r.b.clearSlot(STICK_BIND_BASE, 0)).toBeNull();
    expect(r.b.draft().axes[0]).toBeNull();
    expect(r.b.clearSlot(0, 1), 'the second slot is refused, said').toMatch(/./);
  });
});

describe('what is missing', () => {
  it('names exactly the unset required buttons, in the pass\'s order', () => {
    const r = declined();
    expect(r.b.draftMissing()).toEqual(REQUIRED);
    r.bindRow('Circle');
    r.bindRow('Right stick right');
    r.bindRow('Square');                                                   // an optional one: not among the missing
    expect(r.b.draftMissing()).toEqual(REQUIRED.filter((n) => n !== 'Circle' && n !== 'Right stick right'));
  });
});

describe('Teach this controller with a draft', () => {
  it('the pass starts from the draft: its buttons taught, the first step the first unset one', () => {
    const r = declined();
    r.bindRow('Cross');
    r.bindRow('Circle');
    r.bindRow('D-pad up');
    r.rest();
    expect(r.b.teach()).toBe(true);
    const t = r.b.teachState()!;
    expect(t.name).toBe('START');
    expect(t.taught[0]).toBe(true);
    expect(t.taught[3]).toBe(true);
    r.rest();
    r.hold(INPUT['START']!, HOLD_TO_BIND_MS_ADAPTATION + 32);
    r.rest();
    expect(r.b.teachState()!.name, 'a step the draft set is passed over').toBe('D-pad down');
  });

  it('Skip in that pass keeps what was taught in the draft', () => {
    const r = declined();
    r.bindRow('Cross');
    r.rest();
    r.b.teach();
    r.rest();
    r.hold(INPUT['Circle']!, HOLD_TO_BIND_MS_ADAPTATION + 32);
    r.rest();
    r.b.skipPass();
    expect(r.b.draft().buttons[0]).toEqual({ button: 2 });
    expect(r.b.draft().buttons[1]).toEqual({ button: 1 });
    expect(profile()?.layout ?? null).toBeNull();
  });
});

describe('the draft key', () => {
  it("is the pad profile's identity under a prefix of its own, listed in the page's inventory", () => {
    const p = adapter();
    expect(teachDraftKey(p)).toBe(TEACH_DRAFT_PREFIX + JSON.stringify([p.id, p.mapping, p.buttons.length, p.axes.length]));
    expect(TEACH_DRAFT_PREFIX.startsWith(`${SETUP_KEY}.pad.`), 'not read as a pad profile').toBe(false);
    expect(PAGE_SETTING_KEYS).toContain(TEACH_DRAFT_PREFIX.slice(0, -1));
  });

  it('an unreadable draft, or a store that throws on it, does not throw: the draft reads empty', () => {
    const p = adapter();
    localStorage.setItem(teachDraftKey(p), '{not json');
    const r = declined();
    expect(r.b.draftMissing()).toEqual(REQUIRED);
    expect(r.bindRow('Cross')).toBe(true);
    expect(r.b.draft().buttons[0]).toEqual({ button: 2 });

    localStorage.clear();
    const bad: PadBindingStore = {
      read: (k) => { if (k.startsWith(TEACH_DRAFT_PREFIX)) throw new Error('denied'); return readPreference(k); },
      save: (k, v) => { if (k.startsWith(TEACH_DRAFT_PREFIX)) throw new Error('full'); savePreference(k, v); },
    };
    const q = declined(40_000, bad);
    expect(() => q.b.draft()).not.toThrow();
    expect(q.b.draftMissing()).toEqual(REQUIRED);
    expect(() => q.bindRow('Cross')).not.toThrow();
    expect(() => q.b.clearSlot(0, 0)).not.toThrow();
  });
});

/**
 * The fresh review of the pad batch (e8dcf57e84), SF-4 (product track, a browser adaptation): with the browser's storage
 * refusing every write (blocked site data), Skip still sticks for this page load -- the machine keeps the declined mark in
 * memory, so the pass is not offered again on the next press -- and the rows draft in memory: the draft kept for the visit,
 * the eleven set promoting it to the pad's layout for the visit (nothing reaches storage, nothing throws).
 */
describe('SF-4: storage that refuses every write', () => {
  const blockWrites = () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('denied', 'QuotaExceededError'); });
  afterEach(() => { vi.restoreAllMocks(); resetPadVisit(); });

  it('Skip sticks for the visit: declined in memory, the rows draft, the draft kept, the eleven promote it', () => {
    blockWrites();
    const r = rig([adapter()]);
    r.rest();
    expect(r.b.teach()).toBe(true);
    r.rest(); r.hold(INPUT['Cross']!, HOLD_TO_BIND_MS_ADAPTATION + 32); r.rest();
    expect(r.b.skipPass()).toBe(true);
    expect(localStorage.length, 'nothing reached storage').toBe(0);
    expect(r.b.teachDeclined(), 'declined for this visit').toBe(true);
    expect(r.b.drafting()).toBe(true);
    expect(r.b.draft().buttons[0], 'what the pass taught is the draft').toEqual({ button: 2 });
    r.bindRow('Circle');
    expect(r.b.draft().buttons[1]).toEqual({ button: 1 });
    expect(r.b.draftMissing()).toEqual(REQUIRED.filter((n) => n !== 'Cross' && n !== 'Circle'));
    for (const name of REQUIRED.slice(2)) r.bindRow(name);
    expect(r.kinds()).toContain('taught');
    expect(r.b.usable(), 'the pad usable for the visit').toBe(true);
    expect(r.b.drafting()).toBe(false);
  });

  it('LATER 2206: a write refused after one that landed -- the newer draft kept for the visit wins over the older stored one', () => {
    const r = declined();
    expect(r.bindRow('Cross')).toBe(true);                               // storage works: the draft (Cross) is stored
    expect(localStorage.getItem(teachDraftKey(adapter()))).toContain('"button":2');
    blockWrites();                                                       // then storage refuses (a full or blocked store)
    expect(r.bindRow('Circle')).toBe(true);
    expect(r.b.draft().buttons[0], 'Cross kept').toEqual({ button: 2 });
    expect(r.b.draft().buttons[1], 'Circle, bound after the refusal, is not lost to the older stored draft').toEqual({ button: 1 });
    expect(r.b.draftMissing()).toEqual(REQUIRED.filter((n) => n !== 'Cross' && n !== 'Circle'));
  });

  it('with storage working, the declined mark and the draft are storage\'s (memory holds nothing past a reload)', () => {
    const r = rig([adapter()]);
    r.rest();
    r.b.teach();
    r.b.skipPass();
    expect(localStorage.getItem(teachDeclinedKey(adapter()))).toBe('1');
    localStorage.clear();                                                 // the record cleared (a settings reset): read again
    expect(r.b.teachDeclined(), 'nothing kept beside a store that took the write').toBe(false);
  });
});
