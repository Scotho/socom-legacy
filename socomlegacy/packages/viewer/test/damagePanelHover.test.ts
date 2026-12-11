import { afterEach, describe, expect, it } from 'vitest';
import {
  DAMAGE_BOARD_HOVER_ADAPTATION, DAMAGE_PANEL_STEP_KEYS_ADAPTATION, damagePanelFrame, damagePanelKey, damagePanelRows, damageRowAt,
  stageDamageWindow, type DamageWindowKind,
} from '../src/damagePanel';
import { noInput, type Input } from '../src/gamepad';
import { modernScoreboardFit } from '../src/hud';
import type { DamageReport } from '../src/netPage';
import { scoreboardLayout, scoreboardRowAt, type DamageBoardReport, type ScoreRowInfo } from '../src/scoreboard';

/**
 * LATER 1914, DAMAGE_BOARD_HOVER_ADAPTATION (a BROWSER ADAPTATION, product track; the owner's ask via R239: "hovers that
 * show the details"): the mouse over a damage-board row makes it the highlighted row -- the seat's one highlight, the one
 * the stick and the arrows step -- so the board draws its band and its list exactly as a step to it does. Nothing here
 * changes what the game does.
 */

afterEach(() => { stageDamageWindow(undefined); });

const shot = (part: number | null, dmg: number) => ({ part, dmg, weapon: 'M4A1' });
const report = (): DamageReport => ({
  round: 1, life: false,
  dealt: [
    { id: 3, name: 'Charlie', hits: 2, health: 60, kill: true, shots: [shot(0, 40), shot(3, 20)] },
    { id: 2, name: 'Bravo', hits: 1, health: 25, shots: [shot(null, 25)] },
  ],
  taken: [{ id: 2, name: 'Bravo', hits: 2, health: 40, shots: [shot(4, 30), shot(5, 10)] }, { id: -4, name: null, hits: 1, health: 9 }],
});
const ROWS = 4;

const SIZES: Record<string, { width: number; height: number }> = {
  'newweapnbkrnd.tif': { width: 128, height: 64 }, 'font_text_01.tif': { width: 512, height: 128 }, white: { width: 1, height: 1 },
};
const roomRows: ScoreRowInfo[] = [{ id: 1, name: 'Tester', team: 'seal', kills: 0, deaths: 0, score: 0, alive: true, self: true }];
const info = { player: 'Tester', game: 'MP2', type: 'DEMOLITION', rows: roomRows };
type Frame = { width: number; height: number };
type Fit = { lift: number; scale: number };
const PS2: Frame = { width: 640, height: 448 }, WIDE: Frame = { width: 1920, height: 1080 };
const places: [string, Frame, Fit][] = [
  ['PS2 640x448', PS2, { lift: 0, scale: 1 }],
  ['Modern 1920x1080', WIDE, modernScoreboardFit(WIDE, SIZES, true)],
];

/** Row k's highlight band as the board draws it in this place (the one quad the highlight adds): its frame-pixel box. */
function band(f: Frame, fit: Fit, k: number): { x0: number; x1: number; y0: number; y1: number; cx: number; cy: number } {
  const plain = scoreboardLayout(f, { ...info, damage: damagePanelRows(report()) }, SIZES, fit.lift, fit.scale);
  const lit = scoreboardLayout(f, { ...info, damage: { ...damagePanelRows(report(), k), popover: undefined } }, SIZES, fit.lift, fit.scale);
  const extra = lit.quads.filter((q) => !plain.quads.some((p) => JSON.stringify(p) === JSON.stringify(q)));
  expect(extra).toHaveLength(1);
  const q = extra[0]!;
  return { x0: q.x - q.w / 2, x1: q.x + q.w / 2, y0: q.y - q.h / 2, y1: q.y + q.h / 2, cx: q.x, cy: q.y };
}

describe('damageRowAt: the damage row under a frame pixel, in the board\'s own place', () => {
  for (const [name, f, fit] of places) {
    it(`${name}: inside each drawn row's band (its centre and near its corners) it is that row's index`, () => {
      for (let k = 0; k < ROWS; k++) {
        const b = band(f, fit, k), e = 0.5;
        for (const [x, y] of [[b.cx, b.cy], [b.x0 + e, b.y0 + e], [b.x1 - e, b.y1 - e]] as const) {
          expect(damageRowAt(f, report(), x, y, fit.lift, fit.scale), `row ${k} at (${x}, ${y})`).toBe(k);
        }
      }
    });

    it(`${name}: off every row -- left or right of the bands, above the first, under a block's last drawn row -- null`, () => {
      const first = band(f, fit, 0), lastDealt = band(f, fit, 1), lastTaken = band(f, fit, 3);
      expect(damageRowAt(f, report(), first.x0 - 2, first.cy, fit.lift, fit.scale)).toBeNull();
      expect(damageRowAt(f, report(), first.x1 + 2, first.cy, fit.lift, fit.scale)).toBeNull();
      expect(damageRowAt(f, report(), first.cx, first.y0 - 2, fit.lift, fit.scale)).toBeNull();
      const pitch = lastDealt.cy - first.cy;
      expect(damageRowAt(f, report(), first.cx, lastDealt.cy + pitch, fit.lift, fit.scale)).toBeNull();   // no third dealt row
      expect(damageRowAt(f, report(), first.cx, lastTaken.cy + pitch, fit.lift, fit.scale)).toBeNull();
    });
  }

  it('no report (the titles over empty blocks): no row', () => {
    const b = band(PS2, places[0]![2], 0);
    expect(damageRowAt(PS2, null, b.cx, b.cy)).toBeNull();
  });
});

describe('the seat: a hover is the stick\'s own highlight (DAMAGE_BOARD_HOVER_ADAPTATION)', () => {
  const page = (kind: DamageWindowKind | null) => ({ damageWindow: () => (kind ? { kind, report: report() } : null), screenUp: () => false });
  /** A HUD with the board's place and the pointer on it (`boardPointer`), and the panel it is handed. */
  const hud = (f: Frame, fit: Fit) => {
    const set: ({ report: DamageBoardReport | null } | null)[] = [];
    const h = {
      set, pointer: null as { x: number; y: number } | null,
      setDamagePanel: (p: { report: DamageBoardReport | null } | null) => { set.push(p); },
      boardPointer: () => ({ frame: f, pointer: h.pointer, lift: fit.lift, scale: fit.scale }),
    };
    return h;
  };
  const last = (h: ReturnType<typeof hud>) => h.set[h.set.length - 1]?.report ?? null;
  const frame = (h: ReturnType<typeof hud>, pg: ReturnType<typeof page>, t: number, over: Partial<Input> = {}) =>
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, ...over }, false, 'pad', t);
  /** Opens the panel: SELECT held, the binding pressed and let go. */
  const open = (h: ReturnType<typeof hud>, pg: ReturnType<typeof page>, t: number): number => {
    frame(h, pg, t, { inventory: true }); frame(h, pg, t + 16);
    return t + 32;
  };

  for (const [name, f, fit] of places) {
    it(`${name}: the pointer over row k highlights k with the list the stick shows for k; over row j, j`, () => {
      const h = hud(f, fit), pg = page('round');
      let t = open(h, pg, 0);
      for (const k of [2, 1, 3, 0]) {
        const b = band(f, fit, k);
        h.pointer = { x: b.cx, y: b.cy };
        frame(h, pg, t += 16);
        expect(last(h), `row ${k}`).toEqual(damagePanelRows(report(), k));
      }
    });
  }

  it('off every row the highlight stays on the row last hovered (DAMAGE_BOARD_HOVER_ADAPTATION.leave: stay)', () => {
    expect(DAMAGE_BOARD_HOVER_ADAPTATION.leave).toBe('stay');
    const [, f, fit] = places[0]!, h = hud(f, fit), pg = page('round');
    let t = open(h, pg, 0);
    const b = band(f, fit, 2);
    h.pointer = { x: b.cx, y: b.cy };
    frame(h, pg, t += 16);
    h.pointer = { x: b.x0 - 20, y: b.cy };                                      // off the rows, left
    frame(h, pg, t += 16);
    expect(last(h)).toEqual(damagePanelRows(report(), 2));
    h.pointer = null;                                                           // off the canvas
    frame(h, pg, t += 16);
    expect(last(h)).toEqual(damagePanelRows(report(), 2));
  });

  it('a stick step after a hover moves on from the hovered row, and the pointer resting there does not pull it back', () => {
    const [, f, fit] = places[1]!, h = hud(f, fit), pg = page('round');
    let t = open(h, pg, 0);
    const b = band(f, fit, 1);
    h.pointer = { x: b.cx, y: b.cy };
    frame(h, pg, t += 16);
    frame(h, pg, t += 16, { moveY: -1 });                                       // one step down the rows
    expect(last(h)!.highlight).toMatchObject({ block: 1, row: 0 });
    frame(h, pg, t += 16);                                                      // let go; the pointer still on row 1
    expect(last(h)!.highlight).toMatchObject({ block: 1, row: 0 });
    const c = band(f, fit, 0);
    h.pointer = { x: c.cx, y: c.cy };                                           // a move onto another row: the hover again
    frame(h, pg, t += 16);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 0 });
  });

  it('an arrow after a hover moves on from the hovered row', () => {
    const [, f, fit] = places[0]!, h = hud(f, fit), pg = page('round'), K = DAMAGE_PANEL_STEP_KEYS_ADAPTATION;
    let t = open(h, pg, 0);
    const b = band(f, fit, 2);
    h.pointer = { x: b.cx, y: b.cy };
    frame(h, pg, t += 16);
    expect(damagePanelKey(h, pg, K.down, true, true)).toBe(true);
    frame(h, pg, t += 16);
    expect(last(h)!.highlight).toMatchObject({ block: 1, row: 1 });
    expect(damagePanelKey(h, pg, K.up, true, true)).toBe(true);
    expect(damagePanelKey(h, pg, K.up, true, true)).toBe(true);
    frame(h, pg, t += 16);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 1 });
  });

  it('the pointer over the board (not the panel) moves nothing; the panel opened under it highlights the row under it', () => {
    const [, f, fit] = places[0]!, h = hud(f, fit), pg = page('round');
    const b = band(f, fit, 3);
    h.pointer = { x: b.cx, y: b.cy };
    frame(h, pg, 0);
    expect(h.set[h.set.length - 1]).toMatchObject({ report: null });            // the board, its hint
    open(h, pg, 16);
    expect(last(h)).toEqual(damagePanelRows(report(), 3));
  });

  it('SELECT let go and back: the panel opens on the first row again when the pointer rests off the rows', () => {
    const [, f, fit] = places[0]!, h = hud(f, fit), pg = page('round');
    let t = open(h, pg, 0);
    const b = band(f, fit, 2);
    h.pointer = { x: b.cx, y: b.cy };
    frame(h, pg, t += 16);
    h.pointer = { x: b.x0 - 20, y: b.cy };
    damagePanelFrame(h, pg, new Set(), noInput(), false, 'pad', t += 16);       // SELECT let go: closed
    expect(last(h)).toBeNull();
    open(h, pg, t + 16);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 0 });
  });

  it('a HUD without the board\'s place (no `boardPointer`): the pad-only path, the first row', () => {
    const set: ({ report: DamageBoardReport | null } | null)[] = [], pg = page('round');
    const h = { set, setDamagePanel: (p: { report: DamageBoardReport | null } | null) => { set.push(p); } };
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, inventory: true }, false, 'pad', 0);
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true }, false, 'pad', 16);
    expect(set[set.length - 1]!.report).toEqual(damagePanelRows(report(), 0));
  });
});

describe('the scoreboard\'s own ping hover is unchanged', () => {
  it('scoreboardRowAt reads the room\'s rows as before, the damage report beside them or not', () => {
    const [, f, fit] = places[0]!, b = band(f, fit, 0);
    expect(scoreboardRowAt(f, { rows: roomRows }, b.cx, b.cy, fit.lift, fit.scale)).toBe(1);
    expect(scoreboardRowAt(f, { rows: roomRows }, b.cx, band(f, fit, 1).cy, fit.lift, fit.scale)).toBeNull();
  });
});

// Both reviews' finding (low): on a board WITHOUT the room's rows the drawn band is 161..624 (no widening), so the hover must not
// reach 152..160 or 625..633 there; with the room's rows it is widened (the ping hover's band) as before.
describe("damageRowAt: the hit band matches the drawn band, with and without the room's rows", () => {
  const F = { width: 640, height: 448 };
  // a frame x for a board x at PS2 640x448 (scale 1, lift 0): bx = 320 + (x - 320) -> x = bx
  const rowY = (): number => { for (let y = 0; y < 448; y++) if (damageRowAt(F, report(), 400, y, 0, 1, true) === 0) return y; throw new Error('no row 0'); };
  it('without the room rows (widened false): 156 and 630 hit nothing, 161 and 624 still hit row 0', () => {
    const y = rowY();
    expect(damageRowAt(F, report(), 156, y, 0, 1, false)).toBeNull();
    expect(damageRowAt(F, report(), 630, y, 0, 1, false)).toBeNull();
    expect(damageRowAt(F, report(), 161, y, 0, 1, false)).toBe(0);
    expect(damageRowAt(F, report(), 624, y, 0, 1, false)).toBe(0);
  });
  it('with the room rows (widened, the default): 156 and 630 hit row 0, as the ping hover band', () => {
    const y = rowY();
    expect(damageRowAt(F, report(), 156, y)).toBe(0);
    expect(damageRowAt(F, report(), 630, y)).toBe(0);
  });
});
