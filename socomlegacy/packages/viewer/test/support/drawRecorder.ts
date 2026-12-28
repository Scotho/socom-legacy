import type { UiDrawItem } from '@s2u/ui';
import type { RasterOptions, UiTextures } from '../../src/uiCompositorView';
import type { DrawRecorder, RecordedFrame } from '../uiGpuCorpus';

/**
 * The recorder `walkMenuCorpus` takes the Settings overlay's frames with, where the overlay hands them to the drawer (no
 * source change). `vi.mock` must sit in each test file: `vi.mock('../src/uiCompositorView', async (original) =>
 * (await import('./support/drawRecorder')).recording(await original()))`.
 */
const rec = { on: false, frames: [] as RecordedFrame[] };

export const recorder: DrawRecorder = {
  start: () => { rec.frames.length = 0; rec.on = true; },
  stop: () => { rec.on = false; return rec.frames.splice(0); },
};

/** The compositor with its drawer recorded while `recorder` is on. */
export function recording(actual: typeof import('../../src/uiCompositorView')): typeof import('../../src/uiCompositorView') {
  return {
    ...actual,
    rasterizeUiDrawList: (items: readonly UiDrawItem[], textures: UiTextures, o?: RasterOptions) => {
      if (rec.on) rec.frames.push({ items: items.slice(), textures, transparent: o?.transparent === true });
      return actual.rasterizeUiDrawList(items, textures, o);
    },
  };
}
