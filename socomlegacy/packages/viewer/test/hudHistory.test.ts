import { describe, expect, it, vi } from 'vitest';
import { Vector2 } from 'three';
import { Hud, ROUND_START, DEFAULT_ROUND, hudLayout, MESSAGE_LINES } from '../src/hud';
import { roundChatPost } from '../src/matchMessages';
import { mountRoundChat } from '../src/roundChat';

function playing(): Hud {
  const h = new Hud();
  h.setVisible(true);
  return h;
}
function recall(h: Hud): void { h.setTextLine('', true); h.step(1); }
const rows = (h: Hud) => h.state().model.banner.flatMap(m => m.lines);
const texts = (h: Hud) => rows(h).map(l => l.text);
const alpha = (h: Hud) => Math.max(0, ...h.state().model.banner.map(m => m.alpha));

describe('HUD history, a browser adaptation to the delivered feed', () => {
  it('opens even when empty, holds for send/cancel, then fades on the normal ramp', () => {
    const h = playing();
    h.setTextLine('', true);
    h.step(ROUND_START.fadeIn / 2);
    expect(alpha(h)).toBeCloseTo(0.5);
    expect(h.state().model.recalling).toBe(true);
    const draw = hudLayout({ width: 640, height: 448 }, h.state().model, { 'newweapnbkrnd.tif': { width: 128, height: 64 } });
    expect(draw.rects.banner).toBeDefined();
    expect(draw.rects.message).toBeUndefined();
    h.step(30);
    expect(alpha(h)).toBe(1);
    h.setTextLine('');
    h.step(3);
    expect(alpha(h)).toBeCloseTo(1);
    h.step(ROUND_START.fadeOut / 2);
    expect(alpha(h)).toBeCloseTo(0.5);
    h.step(1);
    expect(h.state().model.banner).toEqual([]);
    expect(h.state().model.recalling).toBeFalsy();
  });

  it('continues from current panel opacity and keeps live posts on independent clocks', () => {
    const h = playing();
    h.postMessage('old');
    h.step(ROUND_START.fadetime + ROUND_START.fadeOut / 2);
    h.setTextLine('', true);
    h.step(ROUND_START.fadeIn / 4);
    expect(alpha(h)).toBeCloseTo(0.75);
    h.setTextLine('typed', true);
    h.step(15);
    expect(h.postsForDev()).toEqual([]);
    expect(texts(h)).toEqual(['old']);
    h.setTextLine('');
    h.step(2.99);
    h.postMessage('fresh');
    h.step(0.01);
    expect(h.state().model.banner.at(-1)?.alpha).toBeCloseTo(0.01 / ROUND_START.fadeIn);
    h.step(0.4);
    expect(texts(h)).toEqual(['fresh']);
    h.step(ROUND_START.fadetime - 0.41);
    expect(alpha(h)).toBeCloseTo(1);
    h.step(1);
    expect(texts(h)).toEqual([]);
  });

  it('keeps a bounded window of wrapped rows stable during arrivals, follows at bottom, closes to latest', () => {
    const h = playing();
    for (let i = 0; i < 130; i++) h.postMessage(String(i));
    h.step(12);
    recall(h);
    expect(texts(h)).toEqual(['122', '123', '124', '125', '126', '127', '128', '129']);
    h.history.scroll(4);
    h.step(0.01);
    const before = texts(h);
    h.postMessage('new');
    h.step(0.01);
    expect(texts(h)).toEqual(before);
    h.history.scroll(9000);
    h.step(0.01);
    expect(texts(h)[0]).toBe('3');
    h.history.scroll(-9000);
    h.postMessage('bottom');
    h.step(0.01);
    expect(texts(h).at(-1)).toBe('bottom');
    h.history.scroll(4);
    h.setTextLine('');
    h.step(0.01);
    expect(texts(h).at(-1)).toBe('bottom');
    expect(texts(h)).toHaveLength(MESSAGE_LINES);
  });

  it('recalls only delivered, wrapped and filtered rows, with their icons and colours intact', () => {
    const h = playing();
    const post = (allow: boolean) => roundChatPost({ hud: h, external: () => allow, censor: () => 'masked words '.repeat(5) });
    const ev = { type: 'chat', name: 'J', sender: 3, round: { side: 'seal', dead: true }, text: 'secret' } as const;
    post(false)({ ...ev, name: 'Denied' });
    mountRoundChat({ hud: h, external: () => false, names: () => [] }).line({ kind: 5, name: 'Nobody', text: 'Nobody: secret' });
    post(true)(ev);
    h.step(1);
    const live = rows(h);
    expect(live.length).toBeGreaterThan(1);
    expect(live[0]?.icon).toBeTruthy();
    expect(live[0]?.segments?.[0]?.rgb).toBeTruthy();
    expect(texts(h).join('')).not.toMatch(/secret|Denied|Nobody/);
    h.step(10);
    recall(h);
    expect(rows(h)).toEqual(live);
    h.setNotice('Notice');
    h.step(1);
    expect(texts(h).at(-1)).toBe('Notice');
    h.clearMessageHistory();
    h.step(1);
    expect(texts(h)).toEqual(['Notice']);
  });

  it('recalls round notices once and never carries them or chat to another map or round', () => {
    const h = playing();
    h.startRound(DEFAULT_ROUND);
    h.step(1);
    h.step(5);
    h.postMessage('first round');
    h.step(1);
    const live = texts(h);
    h.step(20);
    recall(h);
    expect(texts(h)).toEqual(live);
    h.startRound({ ...DEFAULT_ROUND, round: 2 });
    expect(h.history.open).toBe(false);
    recall(h);
    expect(texts(h)).toEqual(['STARTING ROUND 2 OF 11']);
    h.setBitmaps({});
    recall(h);
    expect(texts(h)).toEqual([]);
  });

  it('leaves the original ungated line alone', () => {
    const h = playing();
    h.postMessage('ancient');
    h.step(20);
    h.setTextLine('typing without an opener');
    h.step(1);
    expect(alpha(h)).toBe(0);
  });

  // C108-1: the real frame clock (`Hud.render`, hud.ts), not a supplied dt. Opening or closing the line between two
  // frames stamps the recall at that moment and leaves the next frame's animation step whole.
  it.each([true, false])('a line toggled (open = %s) between frames takes no animation time from the next frame', open => {
    const clock = vi.spyOn(performance, 'now');
    const renderer = { autoClear: false, render() {}, getDrawingBufferSize: (v: Vector2) => v.set(640, 448) };
    const run = (toggle: boolean) => {
      const h = playing();
      h.setTextLine('', !open);
      h.setStance('prone');
      clock.mockReturnValue(1000); h.render(renderer);
      if (toggle) { clock.mockReturnValue(1008); h.setTextLine('', open); }
      clock.mockReturnValue(1016); h.render(renderer);
      return h;
    };
    try {
      const still = run(false).timing(), toggled = run(true);
      const { actionAlpha: _a, ...want } = still;
      const { actionAlpha: _b, ...got } = toggled.timing();
      expect(got).toEqual(want);
      // The recall's own clock starts at the toggle (0.008 s before the frame), as it did when the clock was moved.
      if (open) expect(alpha(toggled)).toBeCloseTo(0.008 / ROUND_START.fadeIn, 9);
    } finally { clock.mockRestore(); }
  });
});
