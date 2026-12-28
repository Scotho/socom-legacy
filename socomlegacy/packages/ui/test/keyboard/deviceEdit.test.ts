import { describe, expect, it } from 'vitest';
import { SKB_SOUND, SoftKeyboard, readSoftKeyboards, type TextInputRequest } from '../../src/keyboard';
import type { TextFace, TextGlyph } from '../../src/text/face';
import { UiVarManager } from '../../src/uiVars';
import { uiParams } from './fixtures';
import { STEP, openedOn, rig, request, typeOnGrid, type Rig } from './walk';

/**
 * SKB_DEVICE_EDIT_ADAPTATION (LATER 3236; a browser adaptation): what a touch device's own keyboard typed goes into the
 * game's keyboard by the rules of the keys it stands for, so the two cannot disagree on a character, a length or a case.
 */
const params = readSoftKeyboards(uiParams());
const opened = (o: Partial<TextInputRequest> = {}): Rig => openedOn(params, o);
const codes = (s: string): number[] => [...s].map((c) => c.codePointAt(0)!);

describe('SoftKeyboard.deviceEdit', () => {
  it('types what the grid types: the same string, the case as the device sent it, one sound an edit', () => {
    const a = opened(), b = opened();
    typeOnGrid(a, 'Bo b');
    for (const s of ['B', 'Bo', 'Bo ', 'Bo b']) expect(b.kb.deviceEdit(codes(s))).toBe(true);
    expect(b.kb.text).toBe(a.kb.text);
    expect(b.sounds).toEqual(Array(4).fill(SKB_SOUND.KEY_PRESS));
  });

  it('a deletion, a word the device replaced, an edit in the middle: the cursor stands after what was typed', () => {
    const r = opened();
    r.kb.deviceEdit(codes('hte cat'));
    r.kb.deviceEdit(codes('the cat'));
    expect([r.kb.text, r.kb.cursor]).toEqual(['the cat', 2]);
    r.kb.deviceEdit(codes('the ca'));
    expect([r.kb.text, r.kb.cursor]).toEqual(['the ca', 6]);
    r.kb.deviceEdit([]);
    expect([r.kb.text, r.kb.cursor]).toEqual(['', 0]);
  });

  it('a paste past the length keeps what fits and refuses the rest with .NEG, as one key too many does', () => {
    const r = opened({ maxChars: 5 });
    expect(r.kb.deviceEdit(codes('abcdefgh'))).toBe(true);
    expect(r.kb.text).toBe('abcde');
    expect(r.sounds).toEqual([SKB_SOUND.NEGATIVE]);
  });

  it('a paste too wide for the line is cut at its end: no letter after the one that did not fit', () => {
    const glyph = (c: string, w: number): [number, TextGlyph] => [c.charCodeAt(0), {
      code: c.charCodeAt(0), texture: 0, baseline: 0, lKerning: 0, rKerning: 0, advance: -1, color: null,
      elements: [{ ul: [0, 0], lr: [w + 1, 10], width: w + 1, height: 9, disp: [0, 0], hscale: 1, vscale: 1 }],
    }];
    const face: TextFace = {
      name: 'font_text_01', textures: [], opacity: 1, scale: 1, xspacing: 0, topy: 0, boty: 0, glowTexture: null, korean: false, shadow: null,
      glyphs: new Map([glyph('W', 19), glyph('i', 1)]),
    };
    const wide = (): SoftKeyboard => {
      const kb = new SoftKeyboard({ params, host: { event: () => {}, valves: () => null, uiVars: () => new UiVarManager(), face: () => face } });
      kb.open(request({ maxChars: 0, maxBytes: 0 }), 'PLAYERNAMEVAR');
      for (let i = 0; i < 10; i++) kb.tick(STEP, true);
      return kb;
    };
    const full = wide();
    while (full.text.length < 100 && full.insert(0x57)) { /* until the next W does not fit */ }
    const kept = full.text;
    expect(kept.length).toBeGreaterThan(1);
    expect(kept.length).toBeLessThan(100);
    expect(full.insert(0x69), 'a narrow letter still would').toBe(true);
    const pasted = wide();
    pasted.deviceEdit(codes(`${kept}Wi`));
    expect(pasted.text).toBe(kept);
  });

  it('a character no key of the game types (an emoji, a line break, a Greek letter) is refused, the others kept', () => {
    const r = opened();
    r.kb.deviceEdit(codes('a\u{1f600}b\nc\u03b1'));
    expect(r.kb.text).toBe('abc');
    expect(r.sounds).toEqual([SKB_SOUND.NEGATIVE]);
  });

  it('a double quote where the entry takes none becomes the single one (NoDQuote, as the key)', () => {
    const r = opened({ noDQuote: true });
    r.kb.deviceEdit(codes('a"b'));
    expect(r.kb.text).toBe("a'b");
  });

  it('nothing changed: nothing done, no sound', () => {
    const r = opened();
    r.kb.deviceEdit(codes('ab'));
    r.sounds.length = 0;
    expect(r.kb.deviceEdit(codes('ab'))).toBe(true);
    expect(r.sounds).toEqual([]);
  });

  it('closed, or still scaling up: false, so the caller keeps it for the next frame', () => {
    const r = rig(params);
    expect(r.kb.deviceEdit(codes('a'))).toBe(false);
    r.kb.open(request(), 'PLAYERNAMEVAR');
    expect(r.kb.busy).toBe(true);
    expect(r.kb.deviceEdit(codes('a'))).toBe(false);
    expect(r.kb.text).toBe('');
  });
});

describe('SoftKeyboard.frame', () => {
  it('the top left of the keyboard as drawn, its pieces over its place included', () => {
    for (const [o, uiVar] of [[{}, 'PLAYERNAMEVAR'], [{ skbName: 'ChatSkb' }, 'CHAT']] as const) {
      const r = opened({ ...o, uiVar });
      const drawn = r.kb.draw().filter((d) => d.kind === 'sprite' && (d.node === 'SkbBackground' || d.node === 'SkbPiece'));
      expect(drawn.length).toBeGreaterThan(0);
      expect(r.kb.frame.y).toBe(Math.min(...drawn.map((d) => (d as { y0: number }).y0)));
      expect(r.kb.frame.x).toBe(15);
    }
  });
});
