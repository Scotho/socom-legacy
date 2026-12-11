// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { BOUND_KEY_SWEEP_MS_ADAPTATION, BoundKeyReader } from '../src/controllerInput';

/**
 * BIND-COLUMN fix round 5 (product track; a browser adaptation, OT.R169): Codex's FAIL of round 4 (cx-bindcol-fix4-02c14ccd19)
 * and the controller's R121 design read (SEAT-BOARDS, R300). The reader owns its own sweep: while any key is held it runs
 * its own frame loop and drops, each frame, a key whose document lost the focus since its press -- so a consumer that
 * skips its reads (the /w line's typing, no controller read, no match at all) never leaves a key held that was let go out
 * of the page's sight. Plus: a same-code repeat made unfocused keeps the press's focus; a key pressed unfocused becomes
 * eligible once its document has the focus; a document going hidden lets go of its own keys only.
 */

interface FakeDoc { focus: boolean; visibilityState: DocumentVisibilityState; hasFocus(): boolean; addEventListener(t: string, fn: (e: Event) => void): void; on: Record<string, (e: Event) => void>; defaultView: { addEventListener: (...a: unknown[]) => void; calls: number } }
function fakeDoc(): FakeDoc {
  const win = { calls: 0, addEventListener(): void { win.calls++; } };
  const d: FakeDoc = {
    focus: true, visibilityState: 'visible', on: {}, defaultView: win,
    hasFocus: () => d.focus,
    addEventListener: (t, fn) => { d.on[t] = fn; },
  };
  return d;
}
function setup() {
  const frames: (() => void)[] = [];
  const r = new BoundKeyReader({ frame: (cb) => { frames.push(cb); } });
  r.want(['KeyF', 'KeyB']);
  /** Runs the frames scheduled so far (each may schedule the next). */
  const tick = (): void => { for (const f of frames.splice(0)) f(); };
  const press = (doc: FakeDoc, code: string): void => doc.on['keydown']!({ code, currentTarget: doc, target: doc, isComposing: false } as unknown as Event);
  const release = (doc: FakeDoc, code: string): void => doc.on['keyup']!({ code, currentTarget: doc, target: doc } as unknown as Event);
  const hide = (doc: FakeDoc): void => { doc.visibilityState = 'hidden'; doc.on['visibilitychange']!({ currentTarget: doc } as unknown as Event); };
  return { r, frames, tick, press, release, hide };
}

describe('fix round 5: the reader sweeps on its own frame while a key is held (Codex P2)', () => {
  it('held, the focus lost while visible, NO isDown read, one of the reader\'s frames, the focus back: the key reads up', () => {
    const { r, tick, press } = setup();
    const a = fakeDoc();
    r.attach(a as unknown as Document);
    press(a, 'KeyF');
    a.focus = false;          // alt-tab to a window beside the page; F let go there (no keyup here); the consumer reads nothing
    tick();                   // the reader's own frame
    a.focus = true;           // back, before any consumer read
    expect(r.isDown('KeyF')).toBe(false);
  });

  it('the loop runs only while a key is held: none scheduled before a press, none left after the release', () => {
    const { r, frames, tick, press, release } = setup();
    const a = fakeDoc();
    r.attach(a as unknown as Document);
    expect(frames).toHaveLength(0);
    press(a, 'KeyF');
    expect(frames.length).toBeGreaterThan(0);
    tick();
    expect(frames.length).toBeGreaterThan(0);   // still held: the next frame is asked for
    release(a, 'KeyF');
    tick();                                     // the frame that sees nothing held asks for no other
    expect(frames).toHaveLength(0);
    press(a, 'KeyF');
    press(a, 'KeyF');                           // a repeat starts no second loop
    expect(frames).toHaveLength(1);
  });

  it('adds no listener to the window', () => {
    const { r, press, tick } = setup();
    const a = fakeDoc();
    r.attach(a as unknown as Document);
    press(a, 'KeyF');
    tick();
    expect(a.defaultView.calls).toBe(0);
    expect(Object.keys(a.on).sort()).toEqual(['keydown', 'keyup', 'visibilitychange']);
  });
});

describe('fix round 5: each key keeps its press\'s focus (Codex P3a)', () => {
  it('a same-code repeat keydown made unfocused keeps focused: the key is still dropped at the focus loss', () => {
    const { r, press } = setup();
    const a = fakeDoc();
    r.attach(a as unknown as Document);
    press(a, 'KeyF');         // focused
    a.focus = false;
    press(a, 'KeyF');         // a repeat, unfocused
    expect(r.isDown('KeyF')).toBe(false);
  });

  it('a key pressed unfocused becomes eligible once its document has the focus, and drops at the next loss', () => {
    const { r, press, tick } = setup();
    const a = fakeDoc();
    r.attach(a as unknown as Document);
    a.focus = false;
    press(a, 'KeyF');         // pressed unfocused
    a.focus = true;
    tick();                   // a frame with the focus: now eligible
    expect(r.isDown('KeyF')).toBe(true);
    a.focus = false;
    tick();
    a.focus = true;
    expect(r.isDown('KeyF')).toBe(false);
  });
});

describe('fix round 5: a document hidden lets go of its own keys only (Codex P3b)', () => {
  it('two documents; B hidden; A\'s key kept, B\'s gone', () => {
    const { r, press, hide } = setup();
    const a = fakeDoc(), b = fakeDoc();
    r.attach(a as unknown as Document);
    r.attach(b as unknown as Document);
    press(a, 'KeyF');
    press(b, 'KeyB');
    hide(b);
    expect(r.isDown('KeyF')).toBe(true);
    expect(r.isDown('KeyB')).toBe(false);
  });
});

/**
 * Fix round 6 (Codex's FAIL of round 5, cx-bindcol-fix5-127f83daa8; the controller's R121 design read, SEAT-BOARDS):
 * (1) the overlay is its own document in an iframe, focused while open: the page's `hasFocus()` stays true while a child
 * frame has the focus, and a key let go there sends its keyup to the frame -- so focus in a child frame counts as away;
 * (2) WebKit stops requestAnimationFrame in a visible, unfocused window -- so the reader's own loop runs on a timer;
 * (3) the loop survives a document whose `hasFocus` throws, and a keydown with no document is not held.
 */
describe('fix round 6: focus in a child frame is away; the loop on a timer', () => {
  it('a key held in the page, the overlay\'s iframe focused, the key let go there: the key reads up', () => {
    const { r, press, tick } = setup();
    const a = fakeDoc() as FakeDoc & { activeElement: { tagName: string } | null };
    a.activeElement = { tagName: 'BODY' };
    r.attach(a as unknown as Document);
    press(a, 'KeyF');
    a.activeElement = { tagName: 'IFRAME' };   // the overlay opens; its document has the focus; the page's hasFocus() stays true
    tick();
    a.activeElement = { tagName: 'BODY' };     // the overlay closes; no keyup reached the page
    expect(r.isDown('KeyF')).toBe(false);
  });

  it('by default the loop runs on a timer, not on requestAnimationFrame (stopped in a visible, unfocused WebKit window)', () => {
    vi.useFakeTimers();
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 0);   // never fires
    try {
      const r = new BoundKeyReader();
      r.want(['KeyF']);
      const a = fakeDoc();
      r.attach(a as unknown as Document);
      a.on['keydown']!({ code: 'KeyF', currentTarget: a, target: a, isComposing: false } as unknown as Event);
      a.focus = false;
      vi.advanceTimersByTime(BOUND_KEY_SWEEP_MS_ADAPTATION + 1);
      a.focus = true;
      expect(r.isDown('KeyF')).toBe(false);
    } finally { raf.mockRestore(); vi.useRealTimers(); }
  });

  it('a keydown with no document is not held (nothing could ever drop it)', () => {
    const { r } = setup();
    r.onDown({ code: 'KeyF', currentTarget: null, target: null, isComposing: false } as unknown as Event);
    expect(r.isDown('KeyF')).toBe(false);
  });

  it('a hasFocus that throws drops the key and never stalls the loop', () => {
    const { r, frames, press, release, tick } = setup();
    const a = fakeDoc();
    let throwing = false;
    a.hasFocus = () => { if (throwing) throw new Error('detached'); return a.focus; };
    r.attach(a as unknown as Document);
    press(a, 'KeyF');
    throwing = true;
    expect(() => tick()).not.toThrow();
    throwing = false;
    expect(r.isDown('KeyF')).toBe(false);
    tick();
    expect(frames).toHaveLength(0);
    press(a, 'KeyB');
    expect(frames).toHaveLength(1);           // the loop starts again
    release(a, 'KeyB');
  });
});

describe('fix round 6 fold: a scheduler that throws never stalls the loop (Codex cx-bindcol-fix6, low)', () => {
  it('the first schedule throws; the next press schedules again', () => {
    let fail = true;
    const frames: (() => void)[] = [];
    const r = new BoundKeyReader({ frame: (cb) => { if (fail) throw new Error('no timer'); frames.push(cb); } });
    r.want(['KeyF']);
    const a = fakeDoc();
    r.attach(a as unknown as Document);
    const ev = { code: 'KeyF', currentTarget: a, target: a, isComposing: false } as unknown as Event;
    expect(() => a.on['keydown']!(ev)).toThrow('no timer');
    fail = false;
    a.on['keydown']!(ev);
    expect(frames).toHaveLength(1);
  });
});
