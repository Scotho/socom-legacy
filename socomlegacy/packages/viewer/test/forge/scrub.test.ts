// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCRUB_THRESHOLD_PX, scrubLive, scrubNumber, wheelAllNumbers, type ScrubDetail } from '../../src/forge/scrub';

/**
 * The dock's number scrub (a browser adaptation, FG.R2 -- the game has no editor): drag a number field left or right to
 * change it, live; a press that does not drag opens the field to type; Escape mid-drag puts the value back.
 */
describe('scrubNumber', () => {
  let input: HTMLInputElement;
  let dispose: () => void = () => undefined;
  const mount = (value: string, rate = 1, digits = 0): { scrubs: number[]; changes: number; cancelled: boolean } => {
    input = document.createElement('input');
    input.type = 'number';
    input.value = value;
    document.body.append(input);
    const seen = { scrubs: [] as number[], changes: 0, cancelled: false };
    input.addEventListener('fx-scrub', (e) => {
      const d = (e as CustomEvent<ScrubDetail>).detail;
      seen.scrubs.push(d.value);
      if (d.cancelled) seen.cancelled = true;
    });
    input.addEventListener('change', () => { seen.changes++; });
    dispose = scrubNumber(input, { rate, digits });
    return seen;
  };
  const pointer = (type: string, x: number, init: MouseEventInit = {}): MouseEvent => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0, ...init });
    (type === 'pointerdown' ? input : document).dispatchEvent(e);
    return e;
  };
  afterEach(() => { dispose(); input.remove(); });

  it('a drag right raises the value by the rate a pixel, live, and commits once at the release', () => {
    const seen = mount('5');
    const down = pointer('pointerdown', 100);
    expect(down.defaultPrevented, 'no focus, no caret: a press is a scrub until it is a click').toBe(true);
    pointer('pointermove', 110);
    pointer('pointermove', 120);
    expect(input.value).toBe('25');
    expect(seen.scrubs.at(-1)).toBe(25);
    expect(seen.changes).toBe(0);
    pointer('pointerup', 120);
    expect(seen.changes).toBe(1);
    expect(input.value).toBe('25');
    expect(document.activeElement).not.toBe(input);
  });

  it('Shift is ten times finer, Ctrl ten times coarser; the value keeps the field\'s digits', () => {
    mount('1', 0.01, 2);
    pointer('pointerdown', 0);
    pointer('pointermove', 50, { shiftKey: true });
    expect(input.value).toBe('1.05');
    pointer('pointermove', 50, { ctrlKey: true });
    expect(input.value).toBe('6');
    pointer('pointerup', 50);
  });

  it('a press that does not pass the threshold is a click: the field opens to type, its text selected, nothing changed', () => {
    const seen = mount('7');
    pointer('pointerdown', 10);
    pointer('pointermove', 10 + SCRUB_THRESHOLD_PX - 1);
    pointer('pointerup', 10 + SCRUB_THRESHOLD_PX - 1);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('7');
    expect(seen.scrubs).toEqual([]);
    expect(seen.changes).toBe(0);
  });

  it('a field being typed in, or a disabled one, is left to the browser', () => {
    const seen = mount('3');
    input.focus();
    expect(pointer('pointerdown', 0).defaultPrevented).toBe(false);
    pointer('pointermove', 80);
    pointer('pointerup', 80);
    expect([input.value, seen.changes]).toEqual(['3', 0]);
    input.blur();
    input.disabled = true;
    expect(pointer('pointerdown', 0).defaultPrevented).toBe(false);
  });

  it('Escape mid-drag puts the value back and commits nothing', () => {
    const seen = mount('4');
    pointer('pointerdown', 0);
    pointer('pointermove', 30);
    expect(input.value).toBe('34');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(input.value).toBe('4');
    expect(seen.scrubs.at(-1)).toBe(4);
    expect(seen.cancelled).toBe(true);
    pointer('pointerup', 30);
    expect(seen.changes).toBe(0);
  });

  it('a blank (mixed) field scrubs too: from its scrubFrom where it names one, else from 0 held to its bounds', () => {
    // The Forge's owner (OT.R112), 2026-12-01: "make the drag mouse work on these mixed gui elements, it should work across all the app".
    // PR #6 (the Forge's owner, OT.R112), 2026-12-06: a field of two decimals, so the start's 0.25 shows (at 0 digits
    // `show` rounds 10.25 to 10, and the press left live broke the next test's Escape).
    let seen = mount('', 1, 2);
    input.dataset['scrubFrom'] = '0.25';
    pointer('pointerdown', 0);
    pointer('pointermove', 10);
    expect(input.value).toBe('10.25');
    pointer('pointerup', 10);
    expect(seen.changes).toBe(1);
    dispose(); input.remove();
    seen = mount('');
    input.min = '1';
    pointer('pointerdown', 0);
    pointer('pointermove', 5);
    expect(input.value).toBe('6');
    pointer('pointerup', 5);
    expect(seen.changes).toBe(1);
  });

  it('Escape on a blank field puts it back blank', () => {
    const seen = mount('');
    pointer('pointerdown', 0);
    pointer('pointermove', 30);
    expect(input.value).toBe('30');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(seen.cancelled).toBe(true);
    expect(input.value).toBe('');
  });

  it('a press is live until its release or its Escape, so the page leaves that Escape to the scrub (FX-9)', () => {
    mount('4');
    expect(scrubLive(document)).toBe(false);
    pointer('pointerdown', 0);
    expect(scrubLive(document), 'a press not yet a drag').toBe(true);
    pointer('pointermove', 30);
    expect(scrubLive(document)).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(scrubLive(document), 'the Escape ended it').toBe(false);
    pointer('pointerdown', 0);
    pointer('pointermove', 30);
    pointer('pointerup', 30);
    expect(scrubLive(document), 'the release ended it').toBe(false);
  });
});

/**
 * The wheel over a number field (`wheelAllNumbers`; the Forge review of 2026-12-22, row 44; a browser adaptation). Wheel
 * travel too small to make a step still ended in a `change`, and a position field shows a rounded number, so the page
 * wrote the rounded value back: scrolling the Inspector with a trackpad while the pointer crossed X, Y or Z moved a prop
 * at 100.4 to 100 and recorded an undo step, silently. A `change` is sent only for a wheel that stepped the value. And
 * where the browser reports Shift with the wheel as sideways travel, "Shift a tenth" never worked: only the downward
 * travel was read.
 */
describe('wheelAllNumbers (row 44)', () => {
  let field: HTMLInputElement;
  let off: () => void = () => undefined;
  const mount = (value: string): { inputs: number; changes: number } => {
    vi.useFakeTimers();
    field = document.createElement('input');
    field.type = 'number';
    field.value = value;
    document.body.append(field);
    const seen = { inputs: 0, changes: 0 };
    field.addEventListener('input', () => { seen.inputs++; });
    field.addEventListener('change', () => { seen.changes++; });
    off = wheelAllNumbers(document);
    return seen;
  };
  const wheel = (init: WheelEventInit): boolean => field.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }));
  afterEach(() => { off(); field.remove(); vi.useRealTimers(); });

  it('travel too small to make a step changes nothing and sends no change: not when the wheel rests, not when the pointer leaves', () => {
    const seen = mount('100');
    wheel({ deltaY: 10 });
    wheel({ deltaY: 12 });
    vi.advanceTimersByTime(1000);                                   // the wheel has rested
    expect(field.value).toBe('100');
    expect(seen).toEqual({ inputs: 0, changes: 0 });
    wheel({ deltaY: -8 });
    field.dispatchEvent(new Event('pointerleave'));
    expect(seen).toEqual({ inputs: 0, changes: 0 });
    off();                                                          // and not when the listener is taken away
    expect(seen.changes).toBe(0);
  });

  it('one notch up steps the value once, heard live, and is one change once the wheel rests', () => {
    const seen = mount('100');
    wheel({ deltaY: -50 });
    expect(field.value).toBe('101');
    expect(seen).toEqual({ inputs: 1, changes: 0 });
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual({ inputs: 1, changes: 1 });
    vi.advanceTimersByTime(1000);
    expect(seen.changes).toBe(1);                                    // one turn, one edit
    // A second turn that makes no step sends no second change.
    wheel({ deltaY: 5 });
    vi.advanceTimersByTime(1000);
    expect(seen.changes).toBe(1);
  });

  it('Shift with sideways travel alone steps a tenth (a browser that turns Shift and the wheel sideways)', () => {
    const seen = mount('100');
    wheel({ deltaX: -50, deltaY: 0, shiftKey: true });
    expect(field.value).toBe('100.1');
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual({ inputs: 1, changes: 1 });
  });

  it('sideways travel without Shift is the page\'s own: the field is left alone and the scroll is not taken', () => {
    const seen = mount('100');
    expect(wheel({ deltaX: -80, deltaY: 0 })).toBe(true);            // not prevented
    vi.advanceTimersByTime(1000);
    expect(field.value).toBe('100');
    expect(seen).toEqual({ inputs: 0, changes: 0 });
  });
});

