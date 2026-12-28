import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AT_REST, DEFAULT_MODEL, HUD_ALIVE_BOX_COLOURS_ADAPTATION, HUD_COLOURS, HUD_LAYOUT, HUD_ROUND_SCORE_LAYOUT_ADAPTATION, hudLayout, hudPass,
  ROUND_SCREEN_HIDES, SCOREBOARD_HIDES, SPECTATOR_HIDES, START_MENU_HIDES, TEAMMATE_HIDES,
  type HudModel, type HudQuad, type HudSpectatorView, type HudTiming,
} from '../src/hud';
import { FONT_TEXT_01, textRise, TEXT_V } from '../src/hudFont';
import { VOICE_TALK_ICON } from '../src/hudVoice';
import { deadHelpLines } from '../src/weaponSelect';
import { Settings } from '@s2u/card';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { manyRounds, readRoundScore, ROUND_SCORE_DEFAULT_ADAPTATION, ROUND_SCORE_KEY, ROUND_SCORE_VALUES, ROUND_SCORE_WORDS, saveRoundScore } from '../src/roundScore';

/**
 * HUD-ROUND-SCORE (**a browser adaptation**, no original; `HUD_ROUND_SCORE_ADAPTATION`, the owner's departure, OT.R237 (3)):
 * the rounds each side has won, on the in-round HUD, so a stream's viewer need not wait for the scoreboard. The numbers
 * are the scoreboard's own (`scoreRows.wins`, the room's `score` message); the look is the alive boxes' (HUD-ALIVE-BOXES);
 * the place is the free corner above the health bar's left end. Fakes only; the bitmaps' sizes are the HUD pin's
 * (`test/golden/hudBitmaps.json`, read off the disc's MP2). When the page says it is drawn is `./netPageRoundScore.test.ts`'s.
 */

const PIN = JSON.parse(readFileSync(new URL('./golden/hudBitmaps.json', import.meta.url), 'utf8')) as { bitmaps: Record<string, { width: number; height: number }> };
const SIZES: Record<string, { width: number; height: number }> = { ...Object.fromEntries(
  Object.entries(PIN.bitmaps).map(([name, b]) => [name, { width: b.width, height: b.height }])), white: { width: 1, height: 1 } };
const PS2 = { width: 640, height: 448 };
const FONT = 'font_text_01.tif';
const L = HUD_ROUND_SCORE_LAYOUT_ADAPTATION;

const scored = (seal: number, terrorist: number): Pick<HudModel, 'scoreRows' | 'roundScore'> => ({ roundScore: true, scoreRows: { rows: [], spectators: [], wins: { seal, terrorist } } });
const ofScore = (quads: readonly HudQuad[]) => quads.filter((q) => q.element === 'roundScore');
const layout = (over: Partial<HudModel> = {}, frame = PS2, timing: HudTiming = AT_REST) =>
  hudLayout(frame, { ...DEFAULT_MODEL, ...over }, SIZES, timing).quads;
const boxes = (q: readonly HudQuad[]) => ofScore(q).filter((x) => x.texture === 'white');
// The numbers are drawn white at full alpha (the alive numbers' `HUD_COLOURS.voiceCount`); the label at the HUD's text alpha.
const numberCells = (q: readonly HudQuad[]) => ofScore(q).filter((x) => x.texture === FONT && x.rgba[0] === 1 && x.rgba[3] === 1);
const labelCells = (q: readonly HudQuad[]) => ofScore(q).filter((x) => x.texture === FONT && x.rgba[0] === 1 && x.rgba[3] === HUD_COLOURS.text[3]);
const span = (g: readonly HudQuad[]) => [Math.min(...g.map((x) => x.x - x.w / 2)), Math.max(...g.map((x) => x.x + x.w / 2))] as const;
const top = (g: readonly HudQuad[]) => Math.min(...g.map((x) => x.y - x.h / 2));
const bottom = (g: readonly HudQuad[]) => Math.max(...g.map((x) => x.y + x.h / 2));

describe('HUD-ROUND-SCORE (a browser adaptation): the rounds won, SEALs left, Terrorists right', () => {
  it('draws nothing unless the page says so (`roundScore`), though the rows and wins are told (the offline room\'s are)', () => {
    for (const roundScore of [undefined, false]) expect(ofScore(layout({ ...scored(1, 2), roundScore }))).toEqual([]);
    expect(ofScore(layout(scored(1, 2)))).not.toEqual([]);
  });

  it('draws nothing without the room\'s wins: no rows, or rows told with no wins', () => {
    expect(ofScore(layout({ roundScore: true }))).toEqual([]);
    expect(ofScore(layout({ roundScore: true, scoreRows: { rows: [], spectators: [] } }))).toEqual([]);
    expect(ofScore(layout({ roundScore: true, scoreRows: { rows: null, spectators: [], wins: { seal: 1, terrorist: 2 } } }))).toEqual([]);
  });

  it('two 16 x 16 boxes above the health bar\'s left end, in the alive boxes\' SEAL and TERRORIST colours', () => {
    // The pair starts at the bar's left edge (488) and sits 3 above it, its bottom on the voice icon's (361 + 32 = 393).
    expect(L.seal.box).toEqual({ x: HUD_LAYOUT.info.bar.x, y: 377, w: 16, h: 16 });
    expect(L.terrorist.box).toEqual({ x: 506, y: 377, w: 16, h: 16 });
    expect(L.seal.box.y + L.seal.box.h).toBe(HUD_LAYOUT.voice.icon.y + HUD_LAYOUT.voice.icon.h);
    const [seal, terrorist] = boxes(layout(scored(3, 2)));
    expect(boxes(layout(scored(3, 2)))).toHaveLength(2);
    expect([seal!.x - seal!.w / 2, seal!.y - seal!.h / 2, seal!.w, seal!.h]).toEqual([488, 377, 16, 16]);
    expect([terrorist!.x - terrorist!.w / 2, terrorist!.y - terrorist!.h / 2, terrorist!.w, terrorist!.h]).toEqual([506, 377, 16, 16]);
    expect(seal!.rgba).toEqual(HUD_ALIVE_BOX_COLOURS_ADAPTATION.seal);
    expect(terrorist!.rgba).toEqual(HUD_ALIVE_BOX_COLOURS_ADAPTATION.terrorist);
  });

  it('each number centred on its own box by the alive boxes\' rule (box x + 7, baseline box y + 13, scale 0.8), 0 to 15', () => {
    expect(L.seal.count).toEqual({ x: L.seal.box.x + 7, y: L.seal.box.y + 13, scale: 0.8, align: 'centre' });
    expect(L.terrorist.count).toEqual({ x: L.terrorist.box.x + 7, y: L.terrorist.box.y + 13, scale: 0.8, align: 'centre' });
    for (let n = 0; n <= 15; n++) {
      const t = String(n), q = numberCells(layout(scored(n, n)));
      expect(q, t).toHaveLength(2 * t.length);
      const [l0, l1] = span(q.slice(0, t.length)), [r0, r1] = span(q.slice(t.length));
      // The same offset from each box's centre (496, 514), and the cells within half a pixel of their box.
      expect((r0 + r1) / 2 - 514, t).toBeCloseTo((l0 + l1) / 2 - 496, 9);
      expect(l0, t).toBeGreaterThanOrEqual(488 - 0.5); expect(l1, t).toBeLessThanOrEqual(504 + 0.5);
      expect(r0, t).toBeGreaterThanOrEqual(506 - 0.5); expect(r1, t).toBeLessThanOrEqual(522 + 0.5);
    }
  });

  it('the label SCORE over the pair, centred on it, at the HUD\'s text colour, its cells clear of the boxes', () => {
    expect(L.label).toEqual({ text: 'SCORE', x: 505, y: 372, scale: 0.6, align: 'centre' });
    const q = layout(scored(3, 2)), cells = labelCells(q);
    expect(cells).toHaveLength('SCORE'.length);
    const [x0, x1] = span(cells);
    expect(Math.abs((x0 + x1) / 2 - 505)).toBeLessThanOrEqual(0.75);   // centred on the pair (488..522)
    expect(x0).toBeGreaterThanOrEqual(488 - 1); expect(x1).toBeLessThanOrEqual(522 + 1);
    expect(bottom(cells)).toBeLessThanOrEqual(L.seal.box.y);           // above the boxes
    // Every string's shadow is the HUD's (`HUD_COLOURS.shadow`): the label's six and the two numbers' one each.
    const shadows = ofScore(q).filter((x) => x.texture === FONT && x.rgba[0] === 0);
    expect(shadows).toHaveLength('SCORE'.length + 2);
    expect(shadows.every((x) => x.rgba[3] === HUD_COLOURS.shadow[3])).toBe(true);
  });

  it('shown and hidden with the info box: hidden under the board, with SPECTATOR HUD off and on a round screen; kept under START and while viewing another', () => {
    expect(SCOREBOARD_HIDES.has('roundScore')).toBe(true);
    expect(ROUND_SCREEN_HIDES.has('roundScore')).toBe(true);
    expect(START_MENU_HIDES.has('roundScore')).toBe(false);
    expect(SPECTATOR_HIDES.has('roundScore')).toBe(false);
    expect(TEAMMATE_HIDES.has('roundScore')).toBe(false);
    const pass = (over: Partial<HudModel>) => ofScore(hudPass(PS2, { ...DEFAULT_MODEL, ...scored(3, 2), ...over }, SIZES, AT_REST, false, null).quads);
    expect(pass({})).not.toEqual([]);
    expect(pass({ scoreboard: true })).toEqual([]);
    expect(pass({ spectatorHud: false })).toEqual([]);
    expect(pass({ startMenu: true })).not.toEqual([]);
    expect(ofScore(hudPass(PS2, { ...DEFAULT_MODEL, ...scored(3, 2) }, SIZES, AT_REST, true, null).quads)).toEqual([]);   // the tactical map
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Every screen shape. The HUD is laid in the console's 640 x 448 frame, scaled by the frame's height and, in this corner,
// pinned to its right edge; the score must keep its place and size there and touch nothing else drawn near it.
// ---------------------------------------------------------------------------------------------------------------------

/** Frames from 4:3 up: the console's own, monitors, laptops, tablets and phones held landscape. */
const FRAMES: Record<string, { width: number; height: number }> = {
  'PS2 640x448': PS2,
  '4:3 800x600': { width: 800, height: 600 },
  '4:3 1024x768': { width: 1024, height: 768 },
  'iPad 4:3 2048x1536': { width: 2048, height: 1536 },
  'iPad Pro 2388x1668': { width: 2388, height: 1668 },
  '3:2 2160x1440': { width: 2160, height: 1440 },
  '16:10 1280x800': { width: 1280, height: 800 },
  '16:10 2880x1800': { width: 2880, height: 1800 },
  '16:9 1280x720': { width: 1280, height: 720 },
  '16:9 1366x768': { width: 1366, height: 768 },
  '16:9 1920x1080': { width: 1920, height: 1080 },
  '16:9 2560x1440': { width: 2560, height: 1440 },
  '16:9 3840x2160': { width: 3840, height: 2160 },
  '21:9 2560x1080': { width: 2560, height: 1080 },
  '21:9 3440x1440': { width: 3440, height: 1440 },
  '32:9 5120x1440': { width: 5120, height: 1440 },
  'phone 19.5:9 2532x1170': { width: 2532, height: 1170 },
  'phone 844x390': { width: 844, height: 390 },
  'phone 20:9 2400x1080': { width: 2400, height: 1080 },
};
/** Narrower than the console's 4:3: an old 5:4 monitor, a squarish window, a phone held upright. */
const NARROW: Record<string, { width: number; height: number }> = {
  '5:4 1280x1024': { width: 1280, height: 1024 },
  'square 1000x1000': { width: 1000, height: 1000 },
  'portrait 1170x2532': { width: 1170, height: 2532 },
};

const WIDE = 'W'.repeat(18);
const LIT: HudTiming = { ...AT_REST, stance: 1, help: 1, voice: { icon: 1, talk: 1 } };
/** Everything this corner can hold at once, for a seat on its own body: the widest numbers too. */
const PLAYER: Partial<HudModel> = {
  ...scored(15, 15), name: WIDE, tag: 'WWWW', health: 0.5, stance: 'prone', action: 'climb',
  voice: { icon: 'action_tune_team.tif', count: '16', right: '16', name: `[WWWW] ${WIDE}`, talk: VOICE_TALK_ICON },
  holdBar: { fill: 0.5 }, c4FuseBar: { fill: 0.5 }, textLine: { text: 'W'.repeat(80), box: 76.8, ink: 100 },
  infoNumber: { count: 16, master: true }, rangeReadout: true,
};
const SPECTATING: HudSpectatorView = {
  path: 'spectator', followed: { name: WIDE, health: 0.5, tag: 'WWWW' }, stats: { kills: 99, deaths: 99, headshots: 99, score: 999 },
};
/** The spectator's help lines, plain, raised one pitch by the view's hint, and one more by a seat's claim. */
const VIEWS: Record<string, HudSpectatorView> = {
  spectator: SPECTATING,
  'spectator, view hint': { ...SPECTATING, pov: 'shown', povRaise: true },
  'spectator, hint and claim': { ...SPECTATING, pov: 'shown', povRaise: true, claim: { line: 'W'.repeat(40), at: 0, share: 0.5 } },
  teammate: { path: 'teammate', followed: { name: WIDE, health: 0.5 }, stats: null, help: deadHelpLines({ ghost: false, watching: true, device: 'pad' }) },
  'own body': { path: 'own', followed: null, stats: null, help: deadHelpLines({ ghost: false, watching: false, device: 'pad' }) },
};
const MODELS: Record<string, Partial<HudModel>> = {
  player: PLAYER,
  'player, scoped': { ...PLAYER, zoom: 4 },
  ...Object.fromEntries(Object.entries(VIEWS).map(([k, v]) => [k, { ...PLAYER, spectator: v }])),
};

const overlap = (a: HudQuad, b: HudQuad): boolean =>
  Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2) > 1e-6 &&
  Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2) > 1e-6;
/**
 * The score's own glyph cells cut at the letters' foot: a cell is 25 rows (`FONT_TEXT_01.cell`) and the letters stand on
 * row 20 (`textRise`), the rows under it holding only descenders -- none in "SCORE" or a digit. Every other element's
 * cells are kept whole, their clear rows included, so the check is strict on them.
 */
const FOOT = textRise(1) / (FONT_TEXT_01.cell * TEXT_V);
const inked = (q: HudQuad): HudQuad => {
  if (q.texture !== FONT) return q;
  const top = q.y - q.h / 2, h = q.h * FOOT;
  return { ...q, y: top + h / 2, h };
};
/** The other elements' quads any of the score's quads overlap, by element. */
const hits = (quads: readonly HudQuad[]): string[] => {
  const mine = ofScore(quads).map(inked), others = quads.filter((q) => q.element !== 'roundScore' && q.element !== 'fader');
  return [...new Set(others.filter((o) => mine.some((m) => overlap(m, o))).map((o) => o.element))].sort();
};
/** A quad in the console's units: its x from the frame's right edge, its y and size over the frame's scale. */
const consoleUnits = (q: HudQuad, frame: { width: number; height: number }) => {
  const s = frame.height / PS2.height;
  return [(q.x - frame.width) / s, q.y / s, q.w / s, q.h / s];
};

describe('HUD-ROUND-SCORE on every screen shape from 4:3 up', () => {
  for (const [name, frame] of Object.entries(FRAMES)) {
    it(`${name}: on screen, the console's place and size pinned to the right edge, touching nothing else`, () => {
      const at = layout(PLAYER, frame, LIT), ps2 = layout(PLAYER, PS2, LIT);
      const mine = ofScore(at), ref = ofScore(ps2);
      expect(mine).toHaveLength(ref.length);
      expect(mine.length).toBeGreaterThan(0);
      for (const q of mine) {
        expect(q.x - q.w / 2).toBeGreaterThanOrEqual(0); expect(q.x + q.w / 2).toBeLessThanOrEqual(frame.width);
        expect(q.y - q.h / 2).toBeGreaterThanOrEqual(0); expect(q.y + q.h / 2).toBeLessThanOrEqual(frame.height);
      }
      mine.forEach((q, i) => consoleUnits(q, frame).forEach((v, k) => expect(v, `${name} quad ${i}`).toBeCloseTo(consoleUnits(ref[i]!, PS2)[k]!, 6)));
      for (const [m, over] of Object.entries(MODELS)) expect(hits(layout(over, frame, LIT)), `${name}, ${m}`).toEqual([]);
    });
  }
});

describe('HUD-ROUND-SCORE narrower than 4:3: no overlap the info box does not already have', () => {
  // Below 4:3 the centred help lines move toward the right-pinned corner and the console's own info box (the bar, the
  // timer's box) already meets them; the score sits inside the bar's columns, so it may meet only what the bar does.
  for (const [name, frame] of Object.entries(NARROW)) {
    it(name, () => {
      for (const [m, over] of Object.entries(MODELS)) {
        const quads = layout(over, frame, LIT);
        const info = quads.filter((q) => q.element === 'bar' || q.element === 'box' || q.element === 'name' || q.element === 'timer' || q.element === 'range');
        const infoHits = new Set(quads.filter((o) => !info.includes(o) && info.some((i) => overlap(i, o))).map((o) => o.element));
        for (const e of hits(quads)) expect(infoHits.has(e as never), `${name}, ${m}: ${e}`).toBe(true);
      }
    });
  }
});

describe('HUD-ROUND-SCORE: a browser setting (s2u.viewer.roundScore), on by default (the owner, OT.R237 (3))', () => {
  it('the key is one of the page keys; Off / On, On by default', () => {
    expect(ROUND_SCORE_KEY).toBe('s2u.viewer.roundScore');
    expect(PAGE_SETTING_KEYS).toContain(ROUND_SCORE_KEY);
    expect(ROUND_SCORE_VALUES.map((v) => ROUND_SCORE_WORDS[v])).toEqual(['Off', 'On']);
    expect(ROUND_SCORE_DEFAULT_ADAPTATION).toBe('on');
  });

  it('reads On unset or unknown, and what was saved', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
    const settings = new Settings(() => storage, () => undefined);
    expect(readRoundScore(settings)).toBe('on');
    data.set(ROUND_SCORE_KEY, 'bogus');
    expect(readRoundScore(settings)).toBe('on');
    saveRoundScore('off', settings);
    expect(data.get(ROUND_SCORE_KEY)).toBe('off');
    expect(readRoundScore(settings)).toBe('off');
  });

  it('a score to draw in the round: more than one round, and never respawn\'s one', () => {
    expect([manyRounds('classic', 11), manyRounds('classic', 2), manyRounds('classic', 1)]).toEqual([true, true, false]);
    expect([manyRounds('respawn', 1), manyRounds('respawn', 11)]).toEqual([false, false]);
  });
});
