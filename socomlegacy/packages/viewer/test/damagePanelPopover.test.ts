import { afterEach, describe, expect, it } from 'vitest';
import {
  DAMAGE_PANEL_COLOURS_ADAPTATION, DAMAGE_PANEL_STEP_KEYS_ADAPTATION, DAMAGE_PANEL_STICK_ADAPTATION, DAMAGE_PANEL_WORDS_ADAPTATION,
  DAMAGE_POPOVER_ADAPTATION, damagePanelFrame, damagePanelKey, damagePanelRows, damagePanelStick, stageDamageWindow,
  type DamageWindowKind,
} from '../src/damagePanel';
import { HIT_LOCATION_NAMES } from '../src/net/combatHealth';
import { noInput, type Input } from '../src/gamepad';
import type { DamageReport } from '../src/netPage';
import { cutLine, SCORE_LAYOUT, SPECTATOR_LINES, scoreboardLayout, type DamageBoardReport } from '../src/scoreboard';

/**
 * W11 task 2 (v0.4.34; the owner, 2026-11-28 ~14:45Z) -- the damage panel's highlighted row and its shots list. A
 * BROWSER ADAPTATION (product track; WM-13's `DAMAGE_REPORT_ADAPTATION` panel -- the original shows no damage numbers):
 * nothing here changes what the game does. Either stick's y steps the highlight (a deadzone, a first step at once, then a
 * held repeat: `DAMAGE_PANEL_STICK_ADAPTATION`), the keyboard's arrows too (`DAMAGE_PANEL_STEP_KEYS_ADAPTATION`), and the
 * highlighted row's hits -- the room's `shots` (task 1) -- are listed body part by body part with each hit's DMG, in the
 * board's own left column, in the SPECTATORS box's place, its frame, ink, font and line pitch (the controller's taste ruling:
 * "a list, simpler and in the board's own frame/ink/font").
 */

afterEach(() => { stageDamageWindow(undefined); });

const shot = (part: number | null, dmg: number) => ({ part, dmg, weapon: 'M4A1' });
const report = (over: Partial<DamageReport> = {}): DamageReport => ({
  round: 1, life: false,
  dealt: [
    { id: 3, name: 'Charlie', hits: 2, health: 60, kill: true, shots: [shot(0, 40), shot(3, 20)] },
    { id: 2, name: 'Bravo', hits: 1, health: 25, shots: [shot(null, 25)] },
  ],
  taken: [{ id: 2, name: 'Bravo', hits: 2, health: 40, shots: [shot(4, 30), shot(5, 10)] }, { id: -4, name: null, hits: 1, health: 9 }],
  ...over,
});
const P = DAMAGE_POPOVER_ADAPTATION, W = DAMAGE_PANEL_WORDS_ADAPTATION;
const texts = (b: DamageBoardReport): string[][] => b.popover!.lines.map((l) => l.cells.map((c) => c.text));

describe('damagePanelRows with a highlight: the row, and its shots list', () => {
  it('no highlight given: no highlight and no list (today\'s panel)', () => {
    const b = damagePanelRows(report());
    expect(b.highlight).toBeUndefined();
    expect(b.popover).toBeUndefined();
  });

  it('the highlight runs down YOU DEALT, then YOU TOOK: index 0 the first dealt row, index 2 the first taken row', () => {
    expect(damagePanelRows(report(), 0).highlight).toEqual({ block: 0, row: 0, rgba: P.highlight.rgba });
    expect(damagePanelRows(report(), 1).highlight).toMatchObject({ block: 0, row: 1 });
    expect(damagePanelRows(report(), 2).highlight).toMatchObject({ block: 1, row: 0 });
    expect(damagePanelRows(report(), 3).highlight).toMatchObject({ block: 1, row: 1 });
    expect(damagePanelRows(report(), 4).highlight).toBeUndefined();            // past the rows: none
    expect(damagePanelRows(report({ dealt: [], taken: [] }), 0).highlight).toBeUndefined();
  });

  it('the list: the row\'s name over each hit, its body part (the hit locations\' names) and its DMG, in the order they landed', () => {
    const b = damagePanelRows(report(), 0);
    expect(b.popover!.title).toBe('Charlie');
    expect(texts(b)).toEqual([[HIT_LOCATION_NAMES[0]!.toUpperCase(), '40'], [HIT_LOCATION_NAMES[3]!.toUpperCase(), '20']]);
    expect(texts(damagePanelRows(report(), 2))).toEqual([['RIGHT LEG', '30'], ['LEFT LEG', '10']]);
    // the board's ink, the part at the column's line pen, the DMG right-aligned to the list's right edge
    for (const l of b.popover!.lines) {
      expect(l.cells.map((c) => [c.x, c.align, c.rgba])).toEqual([[SPECTATOR_LINES.x, 'left', DAMAGE_PANEL_COLOURS_ADAPTATION.ink], [P.dmgRight, 'right', DAMAGE_PANEL_COLOURS_ADAPTATION.ink]]);
    }
  });

  it('a hit the room named no part for reads the no-part word; a departed player\'s row (no name) titles the list with the HITS word', () => {
    expect(texts(damagePanelRows(report(), 1))).toEqual([[W.noPart, '25']]);
    const departed = report({ taken: [{ id: -4, name: null, hits: 1, health: 9, shots: [shot(1, 9)] }] });
    expect(damagePanelRows(departed, 2).popover!.title).toBe(W.hits);
  });

  it('a long name is cut to the column\'s width, as the board cuts a line', () => {
    const long = 'A'.repeat(40);
    const b = damagePanelRows(report({ dealt: [{ id: 3, name: long, hits: 1, health: 5, shots: [shot(0, 5)] }] }), 0);
    expect(b.popover!.title).toBe(cutLine(long, 1, P.titleWidth));
  });

  it('a row the room sent no shots for (an older room) is highlighted with no list', () => {
    const b = damagePanelRows(report(), 3);
    expect(b.highlight).toMatchObject({ block: 1, row: 1 });
    expect(b.popover).toBeUndefined();
  });

  it(`more hits than the box's ${SPECTATOR_LINES.max} lines: the latest ${SPECTATOR_LINES.max - 1} after a "+N" line`, () => {
    const many = Array.from({ length: 11 }, (_, i) => shot(i % 6, i + 1));
    const b = damagePanelRows(report({ dealt: [{ id: 3, name: 'Charlie', hits: 11, health: 66, shots: many }] }), 0);
    expect(b.popover!.lines).toHaveLength(SPECTATOR_LINES.max);
    expect(texts(b)[0]).toEqual([`${W.more}${11 - (SPECTATOR_LINES.max - 1)}`]);
    expect(texts(b).slice(1).map((t) => t[1])).toEqual(['5', '6', '7', '8', '9', '10', '11']);
  });

  it('the hits a line counts past the shots it carries (the room\'s cap) count in the "+N" line', () => {
    const b = damagePanelRows(report({ dealt: [{ id: 3, name: 'Charlie', hits: 40, health: 99, shots: Array.from({ length: 3 }, () => shot(3, 1)) }] }), 0);
    expect(texts(b)[0]).toEqual([`${W.more}${37}`]);
    expect(b.popover!.lines).toHaveLength(4);
  });
});

describe('damagePanelStick: either stick\'s y steps the highlight (DAMAGE_PANEL_STICK_ADAPTATION)', () => {
  const S = DAMAGE_PANEL_STICK_ADAPTATION;
  const at = (moveY: number, lookY = 0): Pick<Input, 'moveY' | 'lookY'> => ({ moveY, lookY });
  it('inside the deadzone: no step; up past it: one step up (-1) at once, down: +1', () => {
    expect(damagePanelStick(null, at(S.deadzone * 0.9), 0).step).toBe(0);
    expect(damagePanelStick(null, at(1), 0).step).toBe(-1);
    expect(damagePanelStick(null, at(-1), 0).step).toBe(1);
    expect(damagePanelStick(null, at(0, 1), 0).step).toBe(-1);                 // the look stick too
    expect(damagePanelStick(null, at(0.2, -0.9), 0).step).toBe(1);             // the stronger of the two
  });
  it('held: nothing more until the delay, then a step each repeat; let go and pushed again: a step at once', () => {
    let s = damagePanelStick(null, at(-1), 1000);
    const steps: number[] = [];
    // 16 ms frames: a step lands on the first frame at or past its time, so the window ends three frames past the second repeat's
    for (let t = 1000 + 16; t <= 1000 + S.delayMs + 2 * S.repeatMs + 3 * 16; t += 16) { const r = damagePanelStick(s.state, at(-1), t); s = r; steps.push(r.step); }
    expect(steps.filter((x) => x !== 0)).toEqual([1, 1, 1]);                   // the delay's, then two repeats
    s = damagePanelStick(s.state, at(0), 2000);
    expect(s.step).toBe(0);
    expect(damagePanelStick(s.state, at(-1), 2016).step).toBe(1);
  });
  it('a turn the other way steps at once', () => {
    const s = damagePanelStick(null, at(-1), 0);
    expect(damagePanelStick(s.state, at(1), 16).step).toBe(-1);
  });
});

describe('damagePanelFrame and damagePanelKey step the highlight while the panel is shown', () => {
  const page = (kind: DamageWindowKind | null) => ({ damageWindow: () => (kind ? { kind, report: report() } : null), screenUp: () => false });
  const spy = () => { const set: ({ report: DamageBoardReport | null } | null)[] = []; return { set, setDamagePanel: (p: { report: DamageBoardReport | null } | null) => { set.push(p); } }; };
  const last = (h: ReturnType<typeof spy>) => h.set[h.set.length - 1]?.report ?? null;
  /** Opens the panel: SELECT held, the binding pressed and let go. */
  function open(h: ReturnType<typeof spy>, pg: ReturnType<typeof page>, now: number): number {
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, inventory: true }, false, 'pad', now);
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true }, false, 'pad', now + 16);
    return now + 32;
  }

  it('the panel opens on the first row; the stick steps it down, held past the last row it stays; SELECT let go and back: the first row again', () => {
    const h = spy(), pg = page('round');
    let t = open(h, pg, 0);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 0 });
    for (let i = 0; i < 200; i++, t += 16) damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, moveY: -1 }, false, 'pad', t);
    expect(last(h)!.highlight).toMatchObject({ block: 1, row: 1 });            // the last of the four rows
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, lookY: 1 }, false, 'pad', t += 16);
    expect(last(h)!.highlight).toMatchObject({ block: 1, row: 0 });            // the look stick, one up
    damagePanelFrame(h, pg, new Set(), noInput(), false, 'pad', t += 16);       // SELECT let go: the panel closes
    expect(last(h)).toBeNull();
    t = open(h, pg, t + 16);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 0 });
  });

  it('a stick already held as the panel opens steps nothing that frame: the first row, then the held repeat (review nit 4)', () => {
    const h = spy(), pg = page('round'), S = DAMAGE_PANEL_STICK_ADAPTATION;
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, moveY: -1 }, false, 'pad', 0);   // the board, walking back
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, inventory: true, moveY: -1 }, false, 'pad', 16);   // opens
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 0 });
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, moveY: -1 }, false, 'pad', 32);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 0 });            // still held: no fresh push
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, moveY: -1 }, false, 'pad', 16 + S.delayMs);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 1 });            // the held repeat
  });

  it('the arrows with the pad\'s SELECT holding the panel (no Tab) are taken too (review nit 5)', () => {
    const h = spy(), pg = page('round'), K = DAMAGE_PANEL_STEP_KEYS_ADAPTATION;
    let t = open(h, pg, 0);                                                     // opened by the pad: input.scoreboard
    expect(damagePanelKey(h, pg, K.down, true, false)).toBe(true);
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true }, false, 'pad', t += 16);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 1 });
  });

  it('an arrow the panel took is the panel\'s till let go: its repeats after SELECT is let go are still taken (review nit 6)', () => {
    const h = spy(), pg = page('round'), K = DAMAGE_PANEL_STEP_KEYS_ADAPTATION;
    let t = open(h, pg, 0);
    expect(damagePanelKey(h, pg, K.down, true, true)).toBe(true);
    damagePanelFrame(h, pg, new Set(), noInput(), false, 'pad', t += 16);       // SELECT let go: the panel closes
    expect(last(h)).toBeNull();
    expect(damagePanelKey(h, pg, K.down, true, false)).toBe(true);              // the OS's repeat: still the panel's
    expect(damagePanelKey(h, pg, K.down, false, false)).toBe(false);            // let go (a release is never taken)
    expect(damagePanelKey(h, pg, K.down, true, false)).toBe(false);             // a fresh press: today's
    expect(damagePanelKey(h, pg, K.up, true, false)).toBe(false);               // an arrow never taken: today's
  });

  it('the stick moves nothing on today\'s board (the panel not shown): no highlight drawn', () => {
    const h = spy(), pg = page('round');
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true, moveY: -1 }, false, 'pad', 0);
    expect(h.set[h.set.length - 1]).toMatchObject({ report: null });              // the board, its hint
  });

  it('the arrows: taken while the panel is shown, each press a step (a repeat too); never otherwise, and never a release', () => {
    const h = spy(), pg = page('round');
    const K = DAMAGE_PANEL_STEP_KEYS_ADAPTATION;
    expect(damagePanelKey(h, pg, K.down, true, true)).toBe(false);              // the board: not the panel's
    let t = open(h, pg, 0);
    expect(damagePanelKey(h, pg, K.down, true, true)).toBe(true);
    expect(damagePanelKey(h, pg, K.down, true, true)).toBe(true);               // the OS's repeat
    expect(damagePanelKey(h, pg, K.down, false, true)).toBe(false);             // a release
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true }, false, 'pad', t += 16);
    expect(last(h)!.highlight).toMatchObject({ block: 1, row: 0 });
    expect(damagePanelKey(h, pg, K.up, true, true)).toBe(true);
    damagePanelFrame(h, pg, new Set(), { ...noInput(), scoreboard: true }, false, 'pad', t += 16);
    expect(last(h)!.highlight).toMatchObject({ block: 0, row: 1 });
    expect(damagePanelKey(h, pg, K.up, false, true)).toBe(false);               // let go (no longer the panel's)
    damagePanelFrame(h, pg, new Set(), noInput(), false, 'pad', t += 16);       // SELECT let go, the pad's too: closed
    expect(damagePanelKey(h, pg, K.up, true, false)).toBe(false);               // a fresh press: not the panel's
    expect(damagePanelKey(h, page(null), K.up, true, true)).toBe(false);        // no window
  });
});

describe('scoreboardLayout draws the highlight and the list in the board\'s own frame', () => {
  const PS2 = { width: 640, height: 448 };
  const SIZES: Record<string, { width: number; height: number }> = {
    'newweapnbkrnd.tif': { width: 128, height: 64 }, 'font_text_01.tif': { width: 512, height: 128 }, white: { width: 1, height: 1 },
  };
  const info = { player: 'Tester', game: 'MP2', type: 'DEMOLITION', spectators: ['Watcher'] };
  const L = SCORE_LAYOUT;

  it('no highlight: the same quads as today\'s panel (the spectators box as it was)', () => {
    const today = scoreboardLayout(PS2, { ...info, damage: damagePanelRows(report()) }, SIZES);
    const none = scoreboardLayout(PS2, { ...info, damage: { ...damagePanelRows(report()), highlight: undefined, popover: undefined } }, SIZES);
    expect(none).toEqual(today);
  });

  it('the highlight: one band of the board\'s backing behind the row, the stripes\' span and height, in the highlight\'s ink', () => {
    const plain = scoreboardLayout(PS2, { ...info, damage: damagePanelRows(report()) }, SIZES);
    const lit = scoreboardLayout(PS2, { ...info, damage: { ...damagePanelRows(report(), 2), popover: undefined } }, SIZES);
    const extra = lit.quads.filter((q) => !plain.quads.some((p) => JSON.stringify(p) === JSON.stringify(q)));
    expect(extra).toHaveLength(1);
    const band = extra[0]!, base = L.teams[1].y + L.rows.dy;                   // the first taken row
    expect([band.texture, band.rgba]).toEqual(['newweapnbkrnd.tif', P.highlight.rgba]);
    expect(band.x - band.w / 2).toBeCloseTo(L.stripe.x0, 6);
    expect(band.x + band.w / 2).toBeCloseTo(L.stripe.x1, 6);
    expect(band.y - band.h / 2).toBeCloseTo(base - L.stripe.up, 6);
    expect(band.y + band.h / 2).toBeCloseTo(base + L.stripe.down, 6);
    // drawn under the row's text: before its first glyph
    const firstGlyph = lit.quads.findIndex((q) => q.texture === 'font_text_01.tif' && Math.abs(q.y - base) < 12 && q.x > L.rows.nameX);
    expect(lit.quads.indexOf(band)).toBeLessThan(firstGlyph);
  });

  it('on a board with the room\'s rows (wider each side): the band spans the odd rows\' stripes as drawn (review finding 2)', () => {
    const rows = [{ id: 1, name: 'Tester', team: 'seal' as const, kills: 0, deaths: 0, score: 0, alive: true, self: true }];
    const roomInfo = { ...info, rows };
    const plain = scoreboardLayout(PS2, { ...roomInfo, damage: damagePanelRows(report()) }, SIZES);
    const lit = scoreboardLayout(PS2, { ...roomInfo, damage: { ...damagePanelRows(report(), 1), popover: undefined } }, SIZES);
    const extra = lit.quads.filter((q) => !plain.quads.some((p) => JSON.stringify(p) === JSON.stringify(q)));
    expect(extra).toHaveLength(1);
    const band = extra[0]!, base = L.teams[0].y + L.rows.dy + L.rows.pitch;   // the second dealt row: an odd row, striped
    const stripe = plain.quads.find((q) => q.texture === 'newweapnbkrnd.tif' && Math.abs(q.y - band.y) < 1e-6 && Math.abs(q.h - band.h) < 1e-6 && q !== band)!;
    expect(stripe).toBeDefined();
    expect(band.x - band.w / 2).toBeCloseTo(stripe.x - stripe.w / 2, 6);
    expect(band.x + band.w / 2).toBeCloseTo(stripe.x + stripe.w / 2, 6);
    expect(band.x - band.w / 2).toBeLessThan(L.stripe.x0);                     // the room's board is wider than the original's
    expect(band.y - band.h / 2).toBeCloseTo(base - L.stripe.up, 6);
  });

  it('the list: in the SPECTATORS box\'s place -- its title where SPECTATORS is, its lines at the box\'s pitch; no spectator drawn', () => {
    const withSpec = scoreboardLayout(PS2, { ...info, damage: damagePanelRows(report(), 0) }, SIZES);
    const noSpec = scoreboardLayout(PS2, { ...info, spectators: [], damage: damagePanelRows(report(), 0) }, SIZES);
    expect(withSpec).toEqual(noSpec);                                          // the watcher's name is not drawn under the list
    // the text pass's glyphs (the shadow's are black) in the SPECTATORS box: the left column, below its top
    const box = (qs: { texture: string; x: number; y: number; rgba: readonly number[] }[]) =>
      qs.filter((q) => q.texture === 'font_text_01.tif' && q.rgba[0] !== 0 && q.x < L.left.x1 && q.y > L.left.spectators.y0);
    const today = scoreboardLayout(PS2, { ...info, damage: damagePanelRows(report()) }, SIZES);
    expect(box(today.quads)).toHaveLength('SPECTATORS'.length + 'Watcher'.length);
    expect(box(withSpec.quads)).toHaveLength('Charlie'.length + 'HEAD40BODY20'.length);   // the title, the two hits
    // the lines at the spectators' pitch: the first line's glyphs one pitch above the second's
    const ys = [...new Set(box(withSpec.quads).map((q) => Math.round(q.y * 10) / 10))].sort((a, b) => a - b);
    expect(ys.length).toBeGreaterThanOrEqual(3);
    const lineYs = ys.filter((y) => y > L.left.spectators.titleAt[1] + 4);
    expect(Math.max(...lineYs) - Math.min(...lineYs)).toBeGreaterThanOrEqual(SPECTATOR_LINES.pitch - 4);
  });
});
