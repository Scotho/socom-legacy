// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { buildTextureInspector, type TextureInspectorHooks } from '../../src/forge/panels/textureInspector';
import type { TextureStateView } from '../../src/forge/geometry/editor';

/** The selected faces' Texture State as the editor reads it (`GeometryEditor.textureStateNow`). */
const STATE: TextureStateView = {
  count: 3, scaleU: 0.25, scaleV: 0.25, shiftU: 0, shiftV: 0, rotate: 0,
  texture: 'brick01', textureMixed: false, texSize: [64, 64], natural: 0.25, metresPerUnit: 0.1,
  detail: { faces: 0, on: null, range: null },
};

function inspector(state: TextureStateView | null, over: Partial<TextureInspectorHooks> = {}) {
  let now = state;
  const hooks: TextureInspectorHooks = {
    state: () => now, reset: vi.fn(), steps: () => ({ shift: 1, rotate: 15 }), change: vi.fn(), preview: vi.fn(),
    align: vi.fn(), detail: vi.fn(), previewDetail: vi.fn(), justify: vi.fn(), browse: vi.fn(), swatch: vi.fn(), ...over,
  };
  const t = buildTextureInspector(document, hooks);
  document.body.replaceChildren(...t.sections);
  t.refresh();
  const button = document.querySelector<HTMLButtonElement>('[aria-label="Texture of the selected faces"]')!;
  return { t, hooks, button, set: (s: TextureStateView | null) => { now = s; t.refresh(); } };
}

describe('the texture inspector (textureInspector): the Texture row', () => {
  it('shows the selected faces texture, its swatch drawn, and a press opens the textures to switch it', () => {
    const { hooks, button } = inspector(STATE);
    expect(button.textContent).toContain('brick01');
    expect(button.disabled).toBe(false);
    expect(hooks.swatch).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), 'brick01');
    button.click();
    expect(hooks.browse).toHaveBeenCalledWith(button);
    // The asset browser button at the row's end, as an object row's: the same textures.
    const browse = document.querySelector<HTMLButtonElement>('[aria-label="Browse textures"]')!;
    expect(browse.closest('.fx-field-row')).toBe(button.closest('.fx-field-row'));
    browse.click();
    expect(hooks.browse).toHaveBeenLastCalledWith(browse);
  });

  it('lays Texture and Units out as property rows, first in the fields', () => {
    inspector(STATE);
    const captions = [...document.querySelectorAll('.fx-fields .fx-field-row > .fx-field-caption')].map((c) => c.textContent);
    expect(captions.slice(0, 3)).toEqual(['Texture', 'Units', 'Scale']);
  });

  it('names faces of different textures Mixed, faces of none No texture, and nothing selected disables it', () => {
    const { button, set } = inspector({ ...STATE, texture: null, textureMixed: true });
    expect(button.textContent).toContain('Mixed');
    set({ ...STATE, texture: null, textureMixed: false });
    expect(button.textContent).toContain('No texture');
    set(null);
    expect(button.disabled).toBe(true);
  });

  it('keeps the face count, the name now on the row alone', () => {
    inspector(STATE);
    expect(document.querySelector('.fx-texture-count')!.textContent).toBe('3 faces');
  });
});
