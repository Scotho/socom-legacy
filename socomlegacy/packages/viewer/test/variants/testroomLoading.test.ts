import { describe, expect, it, vi } from 'vitest';
import { LOADING_UIVARS } from '@s2u/ui/loading';
import type { LoadingScreen } from '../../src/loadingAssets';
import { dressedSurface } from '../../src/loadingPanel';
import type { UiBitmap } from '../../src/uiCompositorView';
import type { DayPictures } from '../../src/variants/dayPictures';
import { dressTestroomLoading, testroomLoadingVariant } from '../../src/variants/testroomLoading';

/**
 * LATER 1612 (product track: a browser adaptation, display only; the original has no Day maps): the TEST ROOM's own loading
 * screen (`../../src/main.ts` `attachLoadingScreen`, the worker's screen) draws a Day load's own picture and its "(DAY)"
 * title, as the lobby's does (DAY-PIC-OVERRIDE, DAY-TITLE); a night load, no variant, a pair off the table or an online
 * room: the screen as read. The test room's variant is its `?variant=` for that load (`loadVariantSearch`).
 */
const bmp = (tag: number, width = 2, height = 1): UiBitmap => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(tag) });
const NIGHT5 = bmp(50), DAY5 = bmp(205);
function screenFor(map = 'RUN/MP5.ZDB', title = 'ABANDONED', picture = 'ld_mp5_prog.tif'): LoadingScreen {
  const vars = new Map([[LOADING_UIVARS.title, title], [LOADING_UIVARS.picture, picture]]);
  return {
    map, layout: {}, libraries: [], spin: null, fade: null, fonts: [], strings: [], unheld: [], missing: [],
    bitmaps: [[picture, NIGHT5]],
    binding: { title, description: ' ', picture, library: 'ui/assetlib/ld/om05', stem: 'OM05', vars },
  } as unknown as LoadingScreen;
}
const pictures: DayPictures = {
  get: (f) => (f === 'abandoned-day-512x256.png' ? DAY5 : null),
  load: (f) => Promise.resolve(f === 'abandoned-day-512x256.png' ? DAY5 : null),
};

describe('the test room\'s loading screen (LATER 1612)', () => {
  it('the load\'s variant: a time on the table, offline; anything else null', () => {
    expect(testroomLoadingVariant('?variant=day', 'MP5')).toBe('day');
    expect(testroomLoadingVariant('?map=x&variant=DAY ', 'mp8')).toBe('day');
    expect(testroomLoadingVariant('', 'MP5')).toBe(null);
    expect(testroomLoadingVariant('?variant=night', 'MP5')).toBe(null);           // MP5 has no night variant
    expect(testroomLoadingVariant('?variant=dusk', 'MP5')).toBe(null);
    expect(testroomLoadingVariant('?variant=day', 'MP2')).toBe(null);             // off the table
    expect(testroomLoadingVariant('?variant=day', 'MP5', { online: true })).toBe(null);   // the switch refuses online
  });

  it('a Day load: the Day picture under the binding\'s name and the "(DAY)" title; the screen given untouched', async () => {
    const s = screenFor();
    const d = await dressTestroomLoading(s, '?variant=day', pictures);
    expect(new Map(d.bitmaps).get('ld_mp5_prog.tif')).toBe(DAY5);
    expect(d.binding?.vars.get(LOADING_UIVARS.title)).toBe('ABANDONED (DAY)');
    expect(new Map(s.bitmaps).get('ld_mp5_prog.tif')).toBe(NIGHT5);
    expect(s.binding?.vars.get(LOADING_UIVARS.title)).toBe('ABANDONED');
  });

  it('a night load, no variant, a pair off the table, online: the very screen read', async () => {
    const s = screenFor();
    expect(await dressTestroomLoading(s, '', pictures)).toBe(s);
    expect(await dressTestroomLoading(s, '?variant=dusk', pictures)).toBe(s);
    expect(await dressTestroomLoading(s, '?variant=day', pictures, { online: true })).toBe(s);
    const mp2 = screenFor('RUN/MP2.ZDB', 'FROSTFIRE', 'ld_mp2_prog.tif');
    expect(await dressTestroomLoading(mp2, '?variant=day', pictures)).toBe(mp2);
  });
});

describe('dressedSurface (LATER 1612): the worker\'s screen dressed before it is shown, the newest show only', () => {
  it('shows the dressed screen; a hide or a newer show before the dress settles paints nothing stale', async () => {
    const shown: LoadingScreen[] = [];
    let hides = 0;
    const inner = { show: (s: LoadingScreen) => { shown.push(s); }, hide: () => { hides++; } };
    let release: (s: LoadingScreen) => void = () => {};
    const slow = screenFor(), fast = screenFor('RUN/MP8.ZDB', 'RAT\'S NEST', 'ld_mp8_prog.tif');
    const surface = dressedSurface(inner, (s) => (s === slow ? new Promise<LoadingScreen>((done) => { release = done; }) : s));
    surface.show(slow);
    surface.hide();
    surface.show(fast);
    await vi.waitFor(() => expect(shown).toEqual([fast]));
    release(slow);
    await new Promise((r) => setTimeout(r, 10));
    expect(shown).toEqual([fast]);                                            // the late dress of the hidden load is dropped
    expect(hides).toBe(1);
  });
});
