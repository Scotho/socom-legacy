import { describe, expect, it } from 'vitest';
import { damageHintText, damagePanelRows } from '../src/damagePanel';
import { AT_REST, DEFAULT_MODEL, Hud, hudPass, modernScoreboardFit, SPECTATOR_HELP, type HudModel, type HudQuad } from '../src/hud';
import { FONT_TEXT_01, layoutText, textWidth } from '../src/hudFont';
import { DAMAGE_HINT_ADAPTATION, damageHintBox, pingBarsPlace, SCORE_LAYOUT, SCORE_TOP, SPECTATOR_LINES } from '../src/scoreboard';

/**
 * WM-13 (the DAMAGE REPORT PANEL, a BROWSER ADAPTATION): nothing is drawn over a round screen -- `hudPass` returns the
 * round screen first, so the panel's state changes no quad and no shape there; without a round screen, the board's
 * place draws the panel.
 */
const SIZES: Record<string, { width: number; height: number }> = {
  'newweapnbkrnd.tif': { width: 128, height: 64 }, 'font_text_01.tif': { width: 512, height: 128 }, white: { width: 1, height: 1 },
  'font_special_01.tif': { width: 256, height: 64 },
};
const report = damagePanelRows({
  round: 1, life: false, dealt: [{ id: 3, name: 'Charlie', hits: 3, health: 100, kill: true }], taken: [{ id: 2, name: 'Bravo', hits: 2, health: 40 }],
});
const screen = { kind: 'roundComplete', secondsLeft: 5, elapsed: 0, winner: null, wins: { seal: 0, terrorist: 0 }, rows: [] };
const frames = [{ width: 640, height: 448 }, { width: 1920, height: 1080 }];

describe('the damage panel and the HUD pass', () => {
  it('a round screen up: the quads and the shapes are identical with the panel on or off, SELECT held or not', () => {
    for (const f of frames) {
      for (const presentation of ['ps2', 'native'] as const) {
        for (const scoreboard of [false, true]) {
          const base = { ...DEFAULT_MODEL, scoreboard, roundScreen: screen } as unknown as HudModel;
          const off = hudPass(f, base, SIZES, AT_REST, false, null, presentation);
          const on = hudPass(f, { ...base, damagePanel: { report, hint: 'x' } } as unknown as HudModel, SIZES, AT_REST, false, null, presentation);
          expect(on.quads).toEqual(off.quads);
          expect(on.tris).toEqual(off.tris);
        }
      }
    }
  });

  it('no round screen, SELECT held: the panel is drawn in the board\'s place', () => {
    const base = { ...DEFAULT_MODEL, scoreboard: true, name: 'Tester' } as HudModel;
    const off = hudPass(frames[0]!, base, SIZES, AT_REST, false, null, 'ps2');
    const on = hudPass(frames[0]!, { ...base, damagePanel: { report, hint: null } } as unknown as HudModel, SIZES, AT_REST, false, null, 'ps2');
    expect(on.quads).not.toEqual(off.quads);
    expect(on.tris).toEqual(off.tris);
  });

  // W11 task 2 (review finding 3): the highlighted row and its shots list through the HUD pass, on a room's board
  const shots = damagePanelRows({
    round: 1, life: false, taken: [],
    dealt: [{ id: 3, name: 'Charlie', hits: 2, health: 60, shots: [{ part: 0, dmg: 40, weapon: 'M4A1' }, { part: 3, dmg: 20, weapon: 'M4A1' }] }],
  }, 0);
  const roomRows = { rows: [{ id: 1, name: 'Tester', team: 'seal' as const, kills: 0, deaths: 0, score: 0, alive: true, self: true }], spectators: ['Watcher'] };

  it('W11: a round screen up, the highlight and its list change no quad and no shape either', () => {
    for (const f of frames) {
      for (const presentation of ['ps2', 'native'] as const) {
        const base = { ...DEFAULT_MODEL, scoreboard: true, roundScreen: screen, scoreRows: roomRows } as unknown as HudModel;
        const off = hudPass(f, base, SIZES, AT_REST, false, null, presentation);
        const on = hudPass(f, { ...base, damagePanel: { report: shots, hint: 'x' } } as unknown as HudModel, SIZES, AT_REST, false, null, presentation);
        expect(on.quads).toEqual(off.quads);
        expect(on.tris).toEqual(off.tris);
      }
    }
  });

  it('W11: on a room\'s board, the highlighted panel draws its band and its list (more quads than the plain panel), no new shapes', () => {
    for (const presentation of ['ps2', 'native'] as const) {
      const base = { ...DEFAULT_MODEL, scoreboard: true, name: 'Tester', scoreRows: roomRows } as unknown as HudModel;
      const plain = hudPass(frames[0]!, { ...base, damagePanel: { report: { ...shots, highlight: undefined, popover: undefined }, hint: null } } as unknown as HudModel, SIZES, AT_REST, false, null, presentation);
      const lit = hudPass(frames[0]!, { ...base, damagePanel: { report: shots, hint: null } } as unknown as HudModel, SIZES, AT_REST, false, null, presentation);
      expect(lit.tris).toEqual(plain.tris);
      expect(lit.quads).not.toEqual(plain.quads);
      // the band: one more backing quad; the list's glyphs ("Charlie", "HEAD40BODY20") in place of "SPECTATORS" and "Watcher"
      const backing = (qs: HudQuad[]) => qs.filter((q) => q.texture === 'newweapnbkrnd.tif').length;
      expect(backing(lit.quads)).toBe(backing(plain.quads) + 1);
    }
  });

  // LATER 1686 (W11's follow-up): the list read back from the drawn glyphs -- each font quad's cell decoded to its
  // character, the left column's text lines in y order, a line's cells split at a wide gap -- not from the model.
  const CELL = new Map<string, string>();
  for (let c = 33; c < 127; c++) {
    const g = layoutText(String.fromCharCode(c), 0, 0, 1).glyphs[0];
    if (g) CELL.set([g.u0, g.v0, g.u1, g.v1].join(), g.char);
  }
  /**
   * The SPECTATORS box's drawn lines (the left column, below the box's top), in y order, each its cells' text and right
   * edges: the board's place on the frame as `scoreboardLayout` puts it (the Modern lift and scale, a room board's `dl`).
   */
  const spectatorsBox = (f: { width: number; height: number }, quads: HudQuad[], presentation: 'ps2' | 'native') => {
    const fit = presentation === 'ps2' ? { lift: 0, scale: 1 } : modernScoreboardFit(f, SIZES, true);
    const s = f.height / 448, k = fit.scale;
    const X = (x: number): number => f.width / 2 + (x - 320) * k * s;
    const Y = (y: number): number => (SCORE_TOP - fit.lift + (y - SCORE_TOP) * k) * s;
    const dl = -pingBarsPlace().grow, B = SCORE_LAYOUT.left;
    const ink = quads.filter((q) => q.element === 'scoreboard' && q.texture === FONT_TEXT_01.texture
      && q.rgba.slice(0, 3).some((v) => v > 0) && q.x + q.w / 2 <= X(B.x1 + dl)
      && q.y - q.h / 2 >= Y(B.spectators.y0) && q.y + q.h / 2 <= Y(B.spectators.y1));
    const rows = new Map<number, HudQuad[]>();
    for (const q of ink) {
      const top = Math.round((q.y - q.h / 2) * 100) / 100;
      rows.set(top, [...(rows.get(top) ?? []), q]);
    }
    return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, qs]) => {
      qs.sort((a, b) => a.x - b.x);
      const cells: { text: string; right: number }[] = [];
      let last = -Infinity;
      for (const q of qs) {
        const ch = CELL.get([q.u0, q.v0, q.u1, q.v1].join());
        expect(ch, `an undecoded glyph at ${q.x}`).toBeDefined();
        if (q.x - q.w / 2 - last > 12 * k * s || cells.length === 0) cells.push({ text: '', right: 0 });
        const cell = cells[cells.length - 1]!;
        cell.text += ch; cell.right = q.x + q.w / 2; last = cell.right;
      }
      return { cells, X: (x: number) => X(x + dl), s: k * s };
    });
  };
  const dmgEdge = SPECTATOR_LINES.x + SCORE_LAYOUT.left.lines.width;   // DAMAGE_POPOVER_ADAPTATION.dmgRight, 142

  it('W11: on a room\'s board, the list\'s glyphs as drawn -- the row\'s name over HEAD 40 / BODY 20, DMG right-aligned; a "+N" line over a capped list', () => {
    const capped = damagePanelRows({
      round: 1, life: false, taken: [],
      dealt: [{ id: 3, name: 'Charlie', hits: 5, health: 100, kill: true, shots: [{ part: 0, dmg: 60, weapon: 'M4A1' }, { part: 3, dmg: 40, weapon: 'M4A1' }] }],
    }, 0);
    const cases: [typeof shots, string[][]][] = [
      [shots, [['Charlie'], ['HEAD', '40'], ['BODY', '20']]],
      [capped, [['Charlie'], ['+3'], ['HEAD', '60'], ['BODY', '40']]],
    ];
    for (const f of frames) {
      for (const presentation of ['ps2', 'native'] as const) {
        const base = { ...DEFAULT_MODEL, scoreboard: true, name: 'Tester', scoreRows: roomRows } as unknown as HudModel;
        // the reader's control: the plain board's box reads its own title and spectator
        const plain = spectatorsBox(f, hudPass(f, base, SIZES, AT_REST, false, null, presentation).quads, presentation);
        expect(plain.map((l) => l.cells.map((c) => c.text)), `${presentation} ${f.width} plain`).toEqual([['SPECTATORS'], ['Watcher']]);
        for (const [report, want] of cases) {
          const lines = spectatorsBox(f, hudPass(f, { ...base, damagePanel: { report, hint: null } } as unknown as HudModel, SIZES, AT_REST, false, null, presentation).quads, presentation);
          const tag = `${presentation} ${f.width}`;
          // the list in the SPECTATORS box's place, every line of it: no SPECTATORS, no Watcher
          expect(lines.map((l) => l.cells.map((c) => c.text)), tag).toEqual(want);
          // each DMG figure ends at the column's line width's end (the pen box; the drawn glyph within 1.5 of it)
          for (const l of lines.filter((u) => u.cells.length === 2)) {
            expect(Math.abs(l.cells[1]!.right - l.X(dmgEdge)) / l.s, tag).toBeLessThan(1.5);
          }
        }
      }
    }
  });

  // LATER 1915 (R239): a shot's boxes drawn on the board -- the shot's line, then each box under it, indented (the
  // scoreboard draws each cell at its own x; read back from the glyphs as above)
  it('LATER 1915: on a room\'s board, a shot of two boxes draws its line and each box under it, indented, DMG right-aligned', () => {
    const boxed = damagePanelRows({
      round: 1, life: false, taken: [],
      dealt: [{ id: 3, name: 'Charlie', hits: 1, health: 30, shots: [{ part: null, dmg: 30, weapon: 'M4A1', boxes: [{ part: 2, dmg: 10 }, { part: 3, dmg: 20, n: 2 }] }] }],
    }, 0);
    for (const f of frames) {
      for (const presentation of ['ps2', 'native'] as const) {
        const base = { ...DEFAULT_MODEL, scoreboard: true, name: 'Tester', scoreRows: roomRows } as unknown as HudModel;
        const lines = spectatorsBox(f, hudPass(f, { ...base, damagePanel: { report: boxed, hint: null } } as unknown as HudModel, SIZES, AT_REST, false, null, presentation).quads, presentation);
        const tag = `${presentation} ${f.width}`;
        expect(lines.map((l) => l.cells.map((c) => c.text)), tag).toEqual([['Charlie'], ['-', '30'], ['LEFTARM', '10'], ['BODYx2', '20']]);
        for (const l of lines.slice(1)) expect(Math.abs(l.cells[1]!.right - l.X(dmgEdge)) / l.s, tag).toBeLessThan(1.5);
      }
    }
  });

  it('Hud.setDamagePanel sets the model\'s field and null clears it', () => {
    const hud = new Hud();
    hud.setDamagePanel({ report, hint: null });
    expect(hud.state().model.damagePanel).toEqual({ report, hint: null });
    hud.setDamagePanel(null);
    expect(hud.state().model.damagePanel ?? null).toBeNull();
  });
});

describe("the damage panel's hint (DAMAGE_HINT_ADAPTATION, placement B above the panel)", () => {
  const LONG = damageHintText('toReport', 'pad'), SHORT = damageHintText('toBoard', 'pad');
  /** The hint's quads -- the board's element above the board's top -- in the 640-wide frame's x (the board's place). */
  const hintOf = (f: { width: number; height: number }, quads: HudQuad[], top: number) => {
    const s = f.height / 448, bx = (x: number): number => 320 + (x - f.width / 2) / s;
    const q = quads.filter((u) => u.element === 'scoreboard' && u.y + u.h / 2 <= top * s + 1e-6);
    return q.length ? { x0: Math.min(...q.map((u) => bx(u.x - u.w / 2))), x1: Math.max(...q.map((u) => bx(u.x + u.w / 2))), n: q.length } : null;
  };
  const model = (hint: string | null, extra: Partial<HudModel> = {}) => ({
    ...DEFAULT_MODEL, scoreboard: true, name: 'Tester', message: 'ALL TERRORISTS ELIMINATED', damagePanel: { report: null, hint }, ...extra,
  }) as unknown as HudModel;

  it("baseline 98, right-aligned to the panel's edge 630, at 0.8 in the help lines' yellow at alpha 100", () => {
    expect(DAMAGE_HINT_ADAPTATION).toMatchObject({ baseline: SCORE_TOP - 6, right: SCORE_LAYOUT.panel.x1, scale: 0.8, alpha: SPECTATOR_HELP.alpha });
    expect(DAMAGE_HINT_ADAPTATION.baseline).toBe(98);
    expect([...DAMAGE_HINT_ADAPTATION.rgb]).toEqual([...SPECTATOR_HELP.rgb]);
    for (const t of [LONG, SHORT]) {
      const b = damageHintBox(t);
      expect(b.x1).toBeCloseTo(630, 9);
      expect(b.x1 - b.x0).toBeCloseTo(textWidth(t, 0.8, { special: true }), 9);
      expect(b.y1).toBeLessThan(SCORE_TOP);                                    // above the panel's top
    }
    expect(damageHintBox(LONG).x0).toBeCloseTo(520, 6);                         // 110 wide ("DAMAGE REPORT" made it 179)
    expect(damageHintBox(SHORT).x0).toBeCloseTo(510, 6);
  });

  it("drawn with the board (PS2): its quads end at 630 and start at the box's pen", () => {
    const f = frames[0]!, pass = hudPass(f, model(LONG), SIZES, AT_REST, false, null, 'ps2');
    const h = hintOf(f, pass.quads, SCORE_TOP);
    expect(h).not.toBeNull();
    expect(h!.x0).toBeGreaterThanOrEqual(damageHintBox(LONG).x0 - 1);
    expect(h!.x1).toBeLessThanOrEqual(630 + 1.5);                              // the last letter's drop shadow
  });

  it('none without the board, none with no hint, none with a round screen up', () => {
    const f = frames[0]!;
    expect(hintOf(f, hudPass(f, model(LONG, { scoreboard: false }), SIZES, AT_REST, false, null, 'ps2').quads, SCORE_TOP)).toBeNull();
    expect(hintOf(f, hudPass(f, model(null), SIZES, AT_REST, false, null, 'ps2').quads, SCORE_TOP)).toBeNull();
    const up = hudPass(f, model(LONG, { roundScreen: screen } as unknown as Partial<HudModel>), SIZES, AT_REST, false, null, 'ps2');
    expect(up.quads.some((q) => q.element === 'scoreboard')).toBe(false);
  });

  it('clear of the message window (PS2 and MODERN, 4:3 and 16:9): the long hint as the short one, or more', () => {
    for (const f of [{ width: 1024, height: 768 }, { width: 1920, height: 1080 }]) {
      for (const presentation of ['ps2', 'native'] as const) {
        const s = f.height / 448, bx = (x: number): number => 320 + (x - f.width / 2) / s;
        const top = presentation === 'native' ? SCORE_TOP - 4 : SCORE_TOP;
        const gap = (t: string): number => {
          const pass = hudPass(f, model(t), SIZES, AT_REST, false, null, presentation);
          const win = pass.quads.filter((q) => q.element === 'banner');
          expect(win.length, `${presentation} ${f.width}`).toBeGreaterThan(0);
          const right = Math.max(...win.map((q) => bx(q.x + q.w / 2)));
          return hintOf(f, pass.quads, top)!.x0 - right;
        };
        const long = gap(LONG), short = gap(SHORT);
        expect(long, `${presentation} ${f.width}`).toBeGreaterThan(short);
        expect(short, `${presentation} ${f.width}`).toBeGreaterThan(0);
        // The pen boxes' gaps (the window's right edge 492): PS2 18 short, 28 long; Modern scaled about x 320 with the board.
        // The drawn glyphs sit up to the pen nudge and the GS sample offset left of the pen: within 1.5.
        const k = presentation === 'ps2' ? 1 : modernScoreboardFit(f, SIZES).scale;
        expect(Math.abs(short - (320 + (510 - 320) * k - 492)), `${presentation} ${f.width} short`).toBeLessThan(1.5);
        expect(Math.abs(long - (320 + (520 - 320) * k - 492)), `${presentation} ${f.width} long`).toBeLessThan(1.5);
      }
    }
  });
});
