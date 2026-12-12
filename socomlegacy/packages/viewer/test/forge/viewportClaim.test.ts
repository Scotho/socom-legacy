// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ViewportClaim } from '../../src/forge/viewportClaim';

/**
 * One tool over the viewport at a time (2026-12-12: "If I press the measure tool, the current active tool should be
 * blocked/hidden/deactived ... I also noticed this the the workplane picking"): while Measure or the workplane pick holds
 * the viewport, the other tools' pointer input stops at the viewport (the camera's own buttons pass) and they are told
 * the pointer left, so their brushes and hovers hide.
 */
function rig() {
  const viewport = document.createElement('div');
  const input = document.createElement('div');
  const outside = document.createElement('div');
  viewport.append(input, outside);
  document.body.append(viewport);
  const heard: string[] = [];
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'click', 'dblclick', 'pointerleave']) input.addEventListener(t, (e) => heard.push(`${t}${(e as MouseEvent).button ?? ''}`), true);
  const claim = new ViewportClaim(viewport, input);
  const fire = (t: string, init: MouseEventInit = {}, at: HTMLElement = input): void => { at.dispatchEvent(new MouseEvent(t, { bubbles: true, button: 0, ...init })); };
  return { claim, heard, fire, input, outside };
}

describe('the viewport claim', () => {
  it("keeps the other tools' pointer input from the viewport while held, the camera's buttons passing", () => {
    const r = rig();
    r.fire('pointermove');
    expect(r.heard).toEqual(['pointermove0']);
    r.heard.length = 0;
    const ends: string[] = [];
    r.claim.take('measure', () => ends.push('measure'));
    expect(r.claim.holder()).toBe('measure');
    expect(r.heard).toEqual(['pointerleave0']);              // told the pointer left: their brushes hide
    r.heard.length = 0;
    r.fire('pointermove'); r.fire('pointerdown'); r.fire('click'); r.fire('dblclick');
    expect(r.heard).toEqual([]);
    // The camera's: a right or middle drag, Alt with the left button (orbit), every let-go.
    r.fire('pointerdown', { button: 2 }); r.fire('pointermove', { buttons: 2 });
    r.fire('pointerdown', { altKey: true }); r.fire('pointermove', { buttons: 1, altKey: true });
    r.fire('pointerup');
    expect(r.heard).toEqual(['pointerdown2', 'pointermove0', 'pointerdown0', 'pointermove0', 'pointerup0']);
    r.heard.length = 0;
    r.claim.letGo('measure');
    expect(r.claim.holder()).toBeNull();
    r.fire('pointerdown');
    expect(r.heard).toEqual(['pointerdown0']);
  });

  it("lets the holder's own viewport listeners (capture) hear the pointer it keeps from the others", () => {
    const r = rig();
    const viewport = r.input.parentElement!;
    const own: string[] = [];
    viewport.addEventListener('pointermove', () => own.push('move'), true);
    viewport.addEventListener('pointerdown', () => own.push('down'), true);
    r.claim.take('workplane', () => {});
    r.fire('pointermove'); r.fire('pointerdown');
    expect(own).toEqual(['move', 'down']);
    expect(r.heard).toEqual(['pointerleave0']);
  });

  it('ends the holder another takes it from; a let-go by one not holding it changes nothing', () => {
    const r = rig();
    const ends: string[] = [];
    r.claim.take('measure', () => { ends.push('measure'); r.claim.letGo('measure'); });
    r.claim.take('workplane', () => ends.push('workplane'));
    expect(ends).toEqual(['measure']);
    expect(r.claim.holder()).toBe('workplane');
    r.claim.letGo('measure');
    expect(r.claim.holder()).toBe('workplane');
    r.claim.end();
    expect(ends).toEqual(['measure', 'workplane']);
    expect(r.claim.holder()).toBeNull();
  });
});
