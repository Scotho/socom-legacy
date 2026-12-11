// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { buildUvEditor, displayToUv, framed, insidePoly, scaleAbout, snapTo, toScreen, toUv, turnAbout, UV_HANDLES, type UvEditorHooks } from '../../src/forge/panels/uvEditor';

/**
 * The UV Editor (the Forge's owner (OT.R112), 2026-12-01: "a mini 2d uv editor ... a button that opens a new texture tool panel"; a browser
 * adaptation): its view arithmetic, its hit test and snap, and its toolbar.
 */
describe('the UV Editor (uvEditor)', () => {
  it('maps uv to the canvas and back, v up', () => {
    const cam = { scale: 200, centre: [0.5, 0.5] as [number, number] };
    expect(toScreen(cam, 400, 400, 0.5, 0.5)).toEqual([200, 200]);
    const [, yTop] = toScreen(cam, 400, 400, 0.5, 1);
    expect(yTop).toBe(100);                                     // v = 1 above the middle
    const back = toUv(cam, 400, 400, ...toScreen(cam, 400, 400, 0.3, 0.8));
    expect(back[0]).toBeCloseTo(0.3); expect(back[1]).toBeCloseTo(0.8);
  });

  it('frames the texture and every face, whichever is the larger', () => {
    const only = framed([], 400, 400);
    expect(only.centre).toEqual([0.5, 0.5]);
    const wide = framed([[[0, 0], [3, 0], [3, 1], [0, 1]]], 400, 400);
    expect(wide.centre[0]).toBeCloseTo(1.5);
    expect(wide.scale).toBeLessThan(only.scale);
  });

  it('snaps to its step, none at 0; and tells inside a face from outside', () => {
    expect(snapTo(0.3, 0.25)).toBeCloseTo(0.25);
    expect(snapTo(0.4, 0.25)).toBeCloseTo(0.5);
    expect(snapTo(0.4, 0)).toBe(0.4);
    const square: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    expect(insidePoly([0.5, 0.5], square)).toBe(true);
    expect(insidePoly([1.5, 0.5], square)).toBe(false);
  });

  it('Fit to texture fits the selection to the whole texture, Treat as one as kept', () => {
    const hooks: UvEditorHooks = {
      view: () => ({ polys: [[[0, 0], [1, 0], [1, 1]]], texture: 'brick', mixed: false, size: [64, 64] }),
      image: () => null, fit: vi.fn(), previewFit: vi.fn(), move: vi.fn(), previewMove: vi.fn(), transform: vi.fn(), previewTransform: vi.fn(),
    };
    const ui = buildUvEditor(document, hooks);
    document.body.replaceChildren(ui.root);
    ui.refresh();
    expect(ui.root.querySelector('.fx-uv-status')!.textContent).toContain('brick (64×64)');
    const fit = [...ui.root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Fit to texture')!;
    fit.click();
    expect(hooks.fit).toHaveBeenCalledWith([0, 0, 1, 1], expect.any(Boolean));
    ui.dispose();
  });

  it('says what to do with nothing selected, and offers no fit', () => {
    const hooks: UvEditorHooks = { view: () => null, image: () => null, fit: vi.fn(), previewFit: vi.fn(), move: vi.fn(), previewMove: vi.fn(), transform: vi.fn(), previewTransform: vi.fn() };
    const ui = buildUvEditor(document, hooks);
    document.body.replaceChildren(ui.root);
    ui.refresh();
    expect(ui.root.querySelector('.fx-uv-status')!.textContent).toContain('Select faces');
    expect([...ui.root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Fit to texture')!.disabled).toBe(true);
    ui.dispose();
  });

  it('scales about the held side and turns about the centre: the point under the handle lands where dragged', () => {
    const apply = (x: { M: readonly number[]; td: readonly number[] }, p: [number, number]): [number, number] =>
      [x.M[0]! * p[0] + x.M[1]! * p[1] + x.td[0]!, x.M[2]! * p[0] + x.M[3]! * p[1] + x.td[1]!];
    const s = scaleAbout([0, 0], 2, 1);                          // the right edge dragged from u = 1 to 2, the left held
    expect(apply(s, [0, 0])).toEqual([0, 0]);
    expect(apply(s, [1, 0.5])).toEqual([2, 0.5]);
    const r = turnAbout([0.5, 0.5], 90);
    const q = apply(r, [1, 0.5]);
    expect(q[0]).toBeCloseTo(0.5); expect(q[1]).toBeCloseTo(1);
    // Eight handles: four corners, four edges' middles, each moving its own sides.
    expect(UV_HANDLES).toHaveLength(8);
    expect(UV_HANDLES.filter((h) => h.sx !== 0 && h.sy !== 0)).toHaveLength(4);
  });

  it('hands a turn drawn at the texture proportions on in its 0..1, unskewed', () => {
    // A texture twice as tall as wide: display y = 2v. A quarter turn in display space about the origin.
    const r = turnAbout([0, 0], 90);
    const { A, t } = displayToUv(r.M, r.td, 2);
    // (u, v) = (1, 0) is display (1, 0) -> display (0, 1) -> uv (0, 0.5).
    expect(A[0] * 1 + A[1] * 0 + t[0]).toBeCloseTo(0);
    expect(A[2] * 1 + A[3] * 0 + t[1]).toBeCloseTo(0.5);
  });
});
