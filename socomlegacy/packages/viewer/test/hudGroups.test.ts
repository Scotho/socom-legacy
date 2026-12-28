import { describe, expect, it } from 'vitest';
import { AT_REST, DEFAULT_MODEL, hudGroupRects, hudLayout, hudPass, type HudModel } from '../src/hudLayout';
import { HudFrameStorage } from '../src/hudFrameStorage';
import type { HudPreferences } from '../src/hudPreferences';

const ps2 = { width: 640, height: 448 };
const sizes = {
  'newweapnbkrnd.tif': { width: 128, height: 64 }, 'm4carbine_icon.tif': { width: 128, height: 32 },
  'firemode.tif': { width: 32, height: 16 }, 'compass_lo.tif': { width: 128, height: 128 },
  'font_text_01.tif': { width: 512, height: 128 }, 'action_x.tif': { width: 32, height: 32 },
  'ret_bomb.tif': { width: 16, height: 16 }, white: { width: 1, height: 1 },
};
const original: HudPreferences = { version: 1, enabled: false, percent: 125, groups: {} };
const model: HudModel = {
  ...DEFAULT_MODEL, name: 'Example', health: .75, infoNumber: { count: 3, master: false }, action: 'action', actionCaption: 'OPEN',
  message: 'Short', textLine: { text: 'Typing', box: 60, ink: 75 }, position: [0, 0],
  extraMarks: [{ bitmap: 'ret_bomb.tif', x: 0, z: -100 }], yaw: 45, fader: .3,
  holdBar: { fill: .5 }, timerBar: { fill: .7 }, smallBanner: [{ alpha: .8, lines: [{ text: 'Pickup', scale: .9 }] }],
  voice: { count: '2', right: '3', name: 'Example', icon: null, talk: null },
};

describe('browser HUD editor geometry', () => {
  it('keeps a long followed name visible when spectator info is docked on the right', () => {
    const spectator = { followed: { name: 'W'.repeat(16), health: 1 }, stats: null };
    const customHud = { ...original, groups: { stats: { s: 1, x: 1, y: 0 } } };
    const rect = hudLayout(ps2, { ...model, spectator, customHud }, sizes).rects.spectatorInfo!;
    expect(rect.x + rect.width).toBeLessThanOrEqual(ps2.width + 1e-6);
  });
  it('keeps distant marks inside the same fixed compass bounds at all four edges', () => {
    for (const x of [0, 1]) for (const y of [0, 1]) for (const yaw of [0, 90, 180, 270]) {
      const customHud = { ...original, groups: { compass: { s: 1, x, y } } };
      const draw = hudLayout(ps2, { ...model, customHud, yaw, extraMarks: [{ bitmap: 'ret_bomb.tif', x: 0, z: -400 }] }, sizes);
      const marks = draw.rects.marks!, box = hudGroupRects(ps2, customHud).compass;
      expect(marks.x).toBeGreaterThanOrEqual(box.x);
      expect(marks.y).toBeGreaterThanOrEqual(box.y);
      expect(marks.x + marks.width).toBeLessThanOrEqual(box.x + box.w);
      expect(marks.y + marks.height).toBeLessThanOrEqual(box.y + box.h);
    }
  });
  it('keeps all eight recalled rows inside the panel at either edge', () => {
    const banner = [{ alpha: 1, lines: Array.from('abcdefgh', text => ({ text, scale: 1 })) }];
    const layout = (y: number, percent: number) => hudLayout(ps2, { ...DEFAULT_MODEL, banner, recalling: true,
      customHud: { ...original, enabled: true, percent, groups: { feed: { x: 0, y, s: 1.6 } } } }, sizes);
    for (const draw of [layout(0, 100), layout(1, 200), hudLayout(ps2, { ...DEFAULT_MODEL, banner, recalling: true }, sizes)]) {
      const { message, banner: panel } = draw.rects;
      expect(draw.quads.filter(q => q.element === 'message')).toHaveLength(16);
      expect(message!.y).toBeGreaterThanOrEqual(panel!.y - .001);
      expect(message!.y + message!.height).toBeLessThanOrEqual(panel!.y + panel!.height + .001);
      expect(panel!.y).toBeGreaterThanOrEqual(-.001);
      expect(panel!.y + panel!.height).toBeLessThanOrEqual(448.001);
    }
  });
  it('keeps the speaking name in the frame when placing voice at the left edge', () => {
    const voice = { ...model.voice!, name: 'Wide example name' };
    const customHud = { ...original, groups: { voice: { s: 1, x: 0, y: .5 } } };
    expect(hudLayout(ps2, { ...model, voice, customHud }, sizes).rects.voice!.x).toBeGreaterThanOrEqual(0);
  });
  it.each([ps2, { width: 1024, height: 768 }, { width: 1920, height: 1080 }])('preserves all original quads and rects after reset on %o', (frame) => {
    const base = hudLayout(frame, model, sizes);
    expect(base.rects.panel!.x).toBeCloseTo(-10 * frame.height / 448);
    expect(hudLayout(frame, { ...model, customHud: original }, sizes)).toEqual(base);
    expect(hudLayout(frame, { ...model, customHud: { ...original, enabled: true, percent: 100, groups: { ammo: { s: 1 } } } }, sizes)).toEqual(base);
  });

  it('combines global and individual scale and moves the whole compass including marks before bounding and storage', () => {
    const customHud: HudPreferences = { ...original, enabled: true, groups: { compass: { s: 1.2, x: 0, y: 1 } } };
    const state = { ...model, customHud };
    const draw = hudLayout(ps2, state, sizes);
    const ring = draw.quads.find(q => q.element === 'compass')!;
    expect(ring).toMatchObject({ w: 144, h: 144, x: 112.5, y: 335.5 });
    expect(draw.rects.compass!.width).toBeCloseTo(Math.SQRT2 * 144);
    expect(hudGroupRects(ps2, customHud).compass).toMatchObject({ x: 0, y: 223, w: 225, h: 225 });
    const mark = draw.quads.find(q => q.element === 'marks')!;
    expect(mark.w).toBe(24);
    expect(Math.hypot(mark.x - ring.x, mark.y - ring.y)).toBeCloseTo(32.5 * 1.5);
    const storage = new HudFrameStorage();
    expect(hudPass(ps2, state, sizes, AT_REST, false, null, 'ps2', storage).quads).toEqual(draw.quads);
    expect(hudPass(ps2, model, sizes, AT_REST, false, null, 'ps2', storage).quads).toEqual(hudLayout(ps2, model, sizes).quads);
  });

  it('applies one transform to each panel, including its shadows, without disturbing other groups or full-screen fades', () => {
    const base = hudLayout(ps2, model, sizes);
    const customHud: HudPreferences = { ...original, groups: { ammo: { s: .5, x: 1, y: 0 }, health: { s: 1.5, x: 0, y: 0 } } };
    const draw = hudLayout(ps2, { ...model, customHud }, sizes);
    expect(draw.rects.panel).toEqual({ x: 555, y: 0, width: 85, height: 37.5 });
    expect(draw.rects.bar).toEqual({ x: 0, y: 0, width: 201, height: 27 });
    expect(draw.quads).toHaveLength(base.quads.length);
    draw.quads.forEach((q, i) => {
      const before = base.quads[i]!;
      if (['panel', 'rounds', 'mags', 'icon', 'firemode'].includes(q.element)) {
        expect(q.x).toBeCloseTo(555 + (before.x + 10) / 2);
        expect(q.y).toBeCloseTo((before.y - 364) / 2);
      } else if (q.element === 'bar' || q.element === 'name') {
        expect(q.x).toBeCloseTo((before.x - 488) * 1.5);
        expect(q.y).toBeCloseTo((before.y - 396) * 1.5);
      } else expect(q).toEqual(before);
    });
  });

  it('anchors global scaling at the correct screen edges and keeps local sizing independent', () => {
    const frame = { width: 900, height: 448 };
    const customHud: HudPreferences = { ...original, enabled: true, groups: { health: { s: .8 } } };
    const rects = hudGroupRects(frame, customHud);
    expect(rects.compass).toEqual({ x: 712.5, y: 18.75, w: 187.5, h: 187.5 });
    expect(rects.health).toEqual({ x: 743.5, y: 387.5, w: 134, h: 18 });
    expect(rects.feed).toEqual({ x: 233.75, y: 0, w: 431.25, h: 123.75 });
    const draw = hudLayout(frame, { ...model, customHud }, sizes);
    expect(draw.rects.bar).toEqual({ x: 743.5, y: 387.5, width: 134, height: 18 });
    expect(draw.rects.fader).toEqual({ x: 0, y: 0, width: 900, height: 448 });
  });

  it('scales every group independently of visible text, progress, zoom and current play mode', () => {
    const samples: HudModel[] = [
      { ...model, roundScore: true, scoreRows: { rows: [], spectators: [], wins: { seal: 1, terrorist: 2 } },
        actionSides: [{ prompt: 'action', colour: 'green' }] },
      { ...model, zoom: 2, binoculars: true, holdBar: null, c4FuseBar: { fill: .25 } },
      { ...model, spectator: { followed: null, stats: null } },
    ];
    for (const sample of samples) {
      const timing = { ...AT_REST, stance: 1 };
      const base = hudLayout(ps2, sample, sizes, timing);
      const customHud = { ...original, enabled: true, percent: 50 };
      const draw = hudLayout(ps2, { ...sample, customHud }, sizes, timing);
      expect(draw.quads.length).toEqual(base.quads.length);
      draw.quads.forEach((q, i) => {
        const before = base.quads[i]!;
        const factor = before.element === 'fader' ? 1 : .5;
        expect(q.w, q.element).toBeCloseTo(before.w * factor);
        expect(q.h, q.element).toBeCloseTo(before.h * factor);
        expect(q.turn).toBe(before.turn);
        expect(q.rgba).toEqual(before.rgba);
      });
    }
  });

  it('fits a narrow frame temporarily, preserving the requested scale and right edge when width returns', () => {
    const customHud: HudPreferences = { ...original, enabled: true, groups: { composer: { x: 1, y: 0, s: 2 } } };
    const narrow = hudGroupRects(ps2, customHud).composer;
    expect(narrow.w).toBeCloseTo(640);
    const wide = hudGroupRects({ width: 1600, height: 448 }, customHud).composer;
    expect(wide).toMatchObject({ x: 125, y: 0, w: 1475, h: 55 });
    expect(hudGroupRects(ps2, customHud).composer).toEqual(narrow);
  });

  it('checks expansion at the moved feed against scaled neighbours, screen edges and unscaled touch controls', () => {
    const frame = { width: 1000, height: 448 };
    const draw = (groups: HudPreferences['groups'], keepClear: HudModel['keepClear'] = []) =>
      hudLayout(frame, { ...DEFAULT_MODEL, message: 'M'.repeat(80), smallBanner: model.smallBanner!, keepClear, customHud: { ...original, groups } }, sizes).rects.banner!;
    const feed = { s: 1, x: .5, y: .5 };
    expect(draw({ feed }).width).toBeCloseTo(345 * 1.25);
    expect(draw({ feed: { ...feed, x: 1 } }).width).toBeCloseTo(345);
    expect(draw({ feed, compass: { x: .88, y: .5, s: 2 } }).width).toBeCloseTo(345);
    expect(draw({ feed }, [{ x0: .66, x1: .73, y0: .48, y1: .52 }]).width).toBeCloseTo(345);
    expect(draw({ feed, pickup: { x: .8, y: .5, s: 1 } }).width).toBeCloseTo(368);
  });

  it('honours spectator visibility and transforms the spectator panel and help independently', () => {
    const spectator = { followed: null, stats: null };
    const customHud: HudPreferences = { ...original, groups: { stats: { s: 1, x: 1, y: 0 }, help: { s: .5, x: 0, y: 0 } } };
    const draw = hudLayout(ps2, { ...model, spectator, customHud }, sizes);
    expect(draw.rects.spectatorInfo!.x).toBe(476);
    expect(draw.rects.help!.y).toBeLessThan(100);
    expect(draw.rects.compass).toBeUndefined();
    expect(draw.rects.panel).toBeUndefined();
  });
});
