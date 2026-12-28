// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControllerInput } from '../src/controllerInput';
import { SETUP_KEY } from '../src/startupSettings';

/**
 * Two standard pads on Automatic (product track, a browser adaptation): the pad in use is kept, but one lying idle never
 * holds the page against another that is pressed. A choice the player made in Options stands. jsdom; synthetic pads.
 */
type Device = { index: number; id: string; connected: boolean; mapping: string; axes: number[]; buttons: { pressed: boolean; value: number }[] };
const device = (index: number, mapping = 'standard'): Device => ({
  index, id: `Pad ${index}`, connected: true, mapping, axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
});
const press = (d: Device, on: boolean): void => { d.buttons[0] = { pressed: on, value: on ? 1 : 0 }; };
const rig = (...first: (Device | null)[]) => {
  let pads = first;
  const input = new ControllerInput();
  const poll = (...now: (Device | null)[]) => { if (now.length) pads = now; input.poll({ getGamepads: () => pads }); return input.raw?.index; };
  /** A button held through the next reads, long enough to be meant. */
  const held = () => { poll(); for (let i = 0; i < 6; i++) { now += 16; poll(); } return input.raw?.index; };
  return { input, poll, held };
};
let now = 0;
beforeEach(() => { localStorage.clear(); now = 10_000; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => { vi.restoreAllMocks(); });

describe('two standard pads on Automatic', () => {
  it('the pad in use missing for one read: back and pressed, it is read again', () => {
    const a = device(0), b = device(1), r = rig(a, b);
    expect(r.poll()).toBe(0);
    expect(r.poll(null, b)).toBe(1);
    expect(r.poll(a, b)).toBe(1);                                 // nobody presses: nothing changes hands
    press(a, true);
    expect(r.held()).toBe(0);
    press(a, false);
    expect(r.poll()).toBe(0);
  });

  it('the idle pad listed first: a press on the second takes over', () => {
    const a = device(0), b = device(1), r = rig(a, b);
    expect(r.poll()).toBe(0);
    press(b, true);
    expect(r.held()).toBe(1);
  });

  it('a tap too short to be told from a copy takes nothing, even from a pad lying on another button', () => {
    const a = device(0), b = device(1), r = rig(a, b);
    b.buttons[7] = { pressed: true, value: 1 };
    r.poll(); now += 1000; r.poll();
    press(b, true); expect(r.poll()).toBe(0); now += 32;
    press(b, false);
    expect(r.held()).toBe(0);
  });

  it('a pad with a button down or a stick over is not taken from, and a drifting stick takes nothing', () => {
    const a = device(0), b = device(1), r = rig(a, b);
    press(a, true); press(b, true);
    expect(r.poll()).toBe(0);
    press(a, false); a.axes = [0.9, 0, 0, 0];
    expect(r.poll()).toBe(0);
    press(b, false); b.axes = [0.9, 0, 0, 0]; a.axes = [0, 0, 0, 0];
    expect(r.poll()).toBe(0);
  });

  it('a button held down since before takes nothing, however long the pad in use lies idle; pressed afresh it does', () => {
    const a = device(0), b = device(1), r = rig(a, b);
    press(b, true);                                               // lying on its button from the first read
    for (let i = 0; i < 5; i++) { expect(r.poll()).toBe(0); now += 1000; }
    press(a, true); r.poll(); press(a, false);
    for (let i = 0; i < 5; i++) { expect(r.poll()).toBe(0); now += 1000; }
    press(b, false); r.poll();
    press(b, true);
    expect(r.held()).toBe(1);
  });

  it('a pad plugged in with its button already down takes nothing until it is pressed', () => {
    const a = device(0), b = device(1), r = rig(a, null);
    r.poll();
    press(b, true);
    expect(r.poll(a, b)).toBe(0);
    expect(r.poll()).toBe(0);
    press(b, false); r.poll();
    press(b, true);
    expect(r.held()).toBe(1);
  });

  it('one controller seen as two pads, the copies a read apart: the page stays with the one in use', () => {
    const a = device(0), b = device(1), r = rig(a, b);
    r.poll();
    for (let i = 0; i < 6; i++) {                                 // quick presses, the first pad's read first each time but released first
      press(a, true); expect(r.poll()).toBe(0); now += 16;
      press(a, false); press(b, true); expect(r.poll()).toBe(0); now += 16;
      press(b, false); expect(r.poll()).toBe(0); now += 100;
    }
  });

  it.each([1, 2])('one controller seen as two pads, the copy not in use %i read(s) ahead after a rest: the page stays, and no press is lost', (ahead) => {
    const a = device(0), b = device(1), r = rig(a, b);
    r.poll();
    for (let i = 0; i < 4; i++) {
      now += 5000; r.poll();                                      // the controller at rest, then pressed for 100 ms
      press(b, true);
      for (let k = 0; k < ahead; k++) { expect(r.poll()).toBe(0); now += 16; }
      press(a, true);
      for (let k = 0; k < 6; k++) { expect(r.poll()).toBe(0); expect(r.input.raw!.buttons[0]!.pressed).toBe(true); now += 16; }
      press(b, false); expect(r.poll()).toBe(0); now += 16;
      press(a, false); expect(r.poll()).toBe(0);
    }
  });

  it('a pad the player chose keeps the page, and a pad of another layout never takes it', () => {
    const a = device(0), b = device(1), r = rig(a, b);
    r.input.selection = `0:${a.id}`;
    press(b, true);
    expect(r.held()).toBe(0);
    const s = rig(a, device(1, ''));
    press(a, false);
    s.poll();
    const other = device(1, ''); press(other, true);
    expect(s.poll(a, other)).toBe(0);
    expect(s.held()).toBe(0);
  });
});

// Two pads of one model share one stored profile (the main controller's decision, 2026-12-22): an ordinary pad's is read
// and written with both connected; a taught pad's is not read (`padTeach.test.ts`: another pad may hang on the same
// adapter) and nothing is written over it. Neither is ever replaced by defaults nobody chose.
describe('two pads of one model', () => {
  const twin = (index: number, mapping: string): Device => ({ ...device(index, mapping), id: 'Twin' });
  const key = (mapping: string): string => `${SETUP_KEY}.pad.${JSON.stringify(['Twin', mapping, 17, 4])}`;
  const own = Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : i === 1 ? 0 : i));
  const stored = JSON.stringify({ version: 1, bindings: own, deadZone: 0.12, crouch: -1, prone: -1 });

  it.each(['auto', 'chosen'] as const)('ordinary pads (%s): the saved bindings are used, and a change keeps the others', (how) => {
    localStorage.setItem(key('standard'), stored);
    const a = twin(0, 'standard'), b = twin(1, 'standard'), r = rig(a, b);
    if (how === 'chosen') r.input.select(`1:${b.id}`);
    r.poll();
    expect([r.input.config.bindings, r.input.config.deadZone]).toEqual([own, 0.12]);
    r.input.config.bindings[5] = 6; r.input.config.bindings[6] = 5;
    r.input.save();
    const want = own.map((v, i) => (i === 5 ? 6 : i === 6 ? 5 : v));
    expect(JSON.parse(localStorage.getItem(key('standard'))!).bindings).toEqual(want);
    r.poll(how === 'chosen' ? null : a, how === 'chosen' ? b : null);        // the other unplugged
    expect(r.input.config.bindings).toEqual(want);
  });

  it.each(['both connected from the start', 'the second plugged in later'] as const)('taught pads, %s: a change writes nothing over the saved layout, and it is back once one is unplugged', (how) => {
    localStorage.setItem(key(''), stored);
    const a = twin(0, ''), b = twin(1, ''), r = rig(a, how.startsWith('both') ? b : null);
    r.poll();
    r.poll(a, b);
    r.input.config.deadZone = 0.3;
    r.input.save();
    expect(localStorage.getItem(key(''))).toBe(stored);
    r.poll();
    expect(r.input.config.deadZone).toBe(0.3);                                // kept for the visit while both are there
    r.poll(a, null);
    expect([r.input.config.bindings, r.input.config.deadZone]).toEqual([own, 0.12]);
  });

  it('taught pads with nothing saved: what is taught with both connected is saved', () => {
    const r = rig(twin(0, ''), twin(1, ''));
    r.poll();
    r.input.config.deadZone = 0.3;
    r.input.save();
    expect(JSON.parse(localStorage.getItem(key(''))!).deadZone).toBe(0.3);
  });
});
