import { describe, expect, it } from 'vitest';
import {
  AT_REST, DEFAULT_MODEL, HUD_TEXT_LINES_MAX_ADAPTATION, hudLayout, hudTextCacheClear, hudTextCacheGlyphs, hudTextCacheSize,
  type HudModel, type HudTiming,
} from '../src/hud';
import { layoutText } from '../src/hudFont';
import { botDisplayName } from '../src/botPresentation';
import { hudLayoutBase } from './frozen/hudLayoutBase';

/**
 * HUD-TEXT-CACHE (#960; a CPU-side browser adaptation, product track): `hudLayout` keeps each line's placed glyphs between
 * frames and hands every later frame that draws the line at the same scale, pen and baseline the SAME array. The review's
 * risk (a): those arrays are shared and only read today; were a caller ever to write into one (a glyph's `x`, its `rgb`),
 * every later frame would draw the written glyph. These pins hold the kept arrays equal to a fresh `layoutText` after
 * frames have read them, and the output past the 256-line cap equal to the frozen base code's (`./frozen/hudLayoutBase`).
 */

const SIZES: Record<string, { width: number; height: number }> = {
  'newweapnbkrnd.tif': { width: 128, height: 64 }, 'm4carbine_icon.tif': { width: 128, height: 32 },
  'firemode.tif': { width: 32, height: 16 }, 'compass_lo.tif': { width: 128, height: 128 },
  'font_text_01.tif': { width: 512, height: 128 }, 'font_special_01.tif': { width: 256, height: 128 },
  'voice_icon.tif': { width: 32, height: 32 }, 'voice_talk.tif': { width: 32, height: 32 }, white: { width: 1, height: 1 },
};
const FRAMES = [{ width: 640, height: 448 }, { width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 1600, height: 896 }, { width: 640, height: 448 }];
/** The stance word drawn (its timing above 0): `HUD_LAYOUT.stance` is right-aligned. */
const SHOWN: HudTiming = { fade: 1, stance: 1, pulse: 0, help: 1, voice: { icon: 1, talk: 1 } };
const m = (over: Partial<HudModel>): HudModel => ({ ...DEFAULT_MODEL, ...over });

const RIGHT = 'CROUCH';                                       // the stance word, `HUD_LAYOUT.stance` align 'right'
const VOICE_RIGHT = 'BRAVO';                                  // the voice element's name, align 'right'
const CENTRED = 'SEALS WIN';                                  // a banner line, align 'centre'
const BOT_INK = `${botDisplayName('ALPHA', true)} KILLED CHARLIE`;   // a bot's gold initial: a glyph with its own rgb
const SPECIAL = 'PRESS X';                                    // a spectator's help line, read with the pad glyphs

const MODELS: HudModel[] = [
  m({ stance: 'crouch', voice: { icon: 'voice_icon.tif', count: '4', name: VOICE_RIGHT, talk: 'voice_talk.tif', right: '3' } }),
  m({ banner: [{ alpha: 1, lines: [{ text: CENTRED, scale: 1 }, { text: BOT_INK, scale: 0.9 }] }], message: 'ROUND 2' }),
  m({ spectator: { path: 'own', followed: null, stats: null, help: [SPECIAL, 'RESPAWN'] } }),
];

/** Each kept placement's array beside the one `layoutText` places now, read as `hudLayout` reads it. */
function keptAgainstFresh(): { line: string; kept: unknown; fresh: unknown }[] {
  return hudTextCacheGlyphs().map((e) => ({
    line: e.line, kept: e.glyphs, fresh: layoutText(e.line, e.pen, e.y, e.scale, { special: e.special }).glyphs,
  }));
}

describe('HUD-TEXT-CACHE: the kept glyph arrays, shared between frames, stay what layoutText places', () => {
  it('a cached glyph array equals a fresh layoutText after several frames (right-aligned, centred, bot-ink and pad-glyph lines)', () => {
    hudTextCacheClear();
    const draw = (frame: { width: number; height: number }): void => {
      for (const model of MODELS) {
        // The output, too, is the base code's on every frame (a written array would show here on the next frame).
        expect(hudLayout(frame, model, SIZES, SHOWN)).toEqual(hudLayoutBase(frame, model, SIZES, SHOWN));
      }
    };
    draw(FRAMES[0]!);
    // The arrays the first frame kept, by line: the later frames are handed these same arrays (a hit), not new ones.
    const first = new Map(hudTextCacheGlyphs().map((e) => [`${e.line}|${e.scale}|${e.special}|${e.pen}|${e.y}`, e.glyphs]));
    for (const frame of FRAMES.slice(1)) draw(frame);

    const entries = hudTextCacheGlyphs();
    for (const line of [RIGHT, VOICE_RIGHT, CENTRED, BOT_INK, SPECIAL]) {
      expect(entries.some((e) => e.line === line), `${JSON.stringify(line)} kept`).toBe(true);
    }
    // Non-vacuity: each wanted line was placed once and its one array served all five frames.
    for (const e of entries) {
      if (![RIGHT, VOICE_RIGHT, CENTRED, BOT_INK, SPECIAL].includes(e.line)) continue;
      expect(first.get(`${e.line}|${e.scale}|${e.special}|${e.pen}|${e.y}`), `${JSON.stringify(e.line)} the first frame's array`).toBe(e.glyphs);
    }
    expect(entries.find((e) => e.line === BOT_INK)!.glyphs.some((g) => g.rgb !== undefined), 'the bot-ink line carries an inked glyph').toBe(true);
    expect(entries.find((e) => e.line === SPECIAL && e.special), 'the help line read with the pad glyphs').toBeDefined();

    for (const { line, kept, fresh } of keptAgainstFresh()) expect(kept, JSON.stringify(line)).toEqual(fresh);
  });

  it('more lines than the cap stay correct: 300 distinct lines over two frames, every layout the base code\'s', () => {
    hudTextCacheClear();
    const LINES = 300;
    expect(LINES).toBeGreaterThan(HUD_TEXT_LINES_MAX_ADAPTATION);
    const half = LINES / 2;
    const banner = (from: number): HudModel => m({
      banner: [{ alpha: 1, lines: Array.from({ length: half }, (_, k) => ({ text: `LINE ${from + k}`, scale: 0.9 })) }],
    });
    const sizes: number[] = [];
    for (const [i, from] of [0, half].entries()) {
      const model = banner(from), frame = FRAMES[i]!;
      expect(hudLayout(frame, model, SIZES, AT_REST), `frame ${i}`).toEqual(hudLayoutBase(frame, model, SIZES, AT_REST));
      sizes.push(hudTextCacheSize());
    }
    // The store was dropped on the way (the second frame's 150 new lines did not all add to the first's), never past the cap.
    expect(sizes[0]).toBeGreaterThanOrEqual(half);
    expect(sizes[1]).toBeLessThan(sizes[0]! + half);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(HUD_TEXT_LINES_MAX_ADAPTATION);
    // Both frames again, each line now kept or placed anew past a drop: still the base code's.
    for (const [i, from] of [0, half].entries()) {
      const model = banner(from), frame = FRAMES[i]!;
      expect(hudLayout(frame, model, SIZES, AT_REST), `again, frame ${i}`).toEqual(hudLayoutBase(frame, model, SIZES, AT_REST));
    }
    // And what is kept after the thrash is what layoutText places.
    const kept = keptAgainstFresh();
    expect(kept.length).toBeGreaterThan(0);
    for (const { line, kept: k, fresh } of kept) expect(k, JSON.stringify(line)).toEqual(fresh);
  });
});
