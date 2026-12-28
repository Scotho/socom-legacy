import { describe, expect, it } from 'vitest';
import { hudGroupRects } from '../../../src/hudLayout';
import { defaultHudPreferences } from '../../../src/hudPreferences';
import { rootFontPx } from '../../../src/console/fit';
import { declIn, read, ruleApplies, rulesOf, type Rule } from '../../console/cascade';

/**
 * REPLAY-BAR-CLEAR (a browser adaptation, product track): in the player's view the shown bar leaves the stance word and
 * the weapon box, which holds the magazines line, free. jsdom has no layout, so the bar's box is computed from arc.css's
 * own declarations and the HUD's boxes from `hudGroupRects`, on the stage the launcher leaves the replay.
 */
const RULES = rulesOf(read('../../src/modern/replays/arc.css'));
const REPLAY = '[data-cx-viewer] .cx-replay[data-arc]';
const ROOT = '[data-cx-viewer] .cx-replay[data-arc][data-layout]:has(.cx-replay__main)';
const DOCK = `${REPLAY} .cx-replay__main > .cx-replay__transport`;
const BAR = `${REPLAY}[data-layout] .cx-replay__main .cx-replay__transport .cx-replay-transport`;
const TOAST = `${REPLAY} .cx-replay__world .cx-replay-hud__toast`;
const pov = (sel: string): string => sel.replace('[data-arc]', '[data-arc][data-arc-pov]');

interface Box { x: number; y: number; w: number; h: number }
interface View { w: number; h: number; full?: boolean; ui?: number }

/** The stage at the launcher's own size: its gutters, header and legend (`shared/ds/base.css`); the screen in full screen. */
function stageOf({ w, h, full }: View): Box {
  if (full) return { x: 0, y: 0, w, h };
  const rem = rootFontPx(w, h, 0), top = (3.375 + 3.5) * rem, bottom = (3 + 4.5) * rem;
  return { x: 6 * rem, y: top, w: w - 12 * rem, h: h - top - bottom };
}

/** The bar and the seek's message as arc.css places them; `inPov` adds the player's view's own rules, which are more specific. */
function placed(view: View, inPov: boolean): { bar: Box; toastFoot: number } {
  const stage = stageOf(view);
  const holds = (r: Rule): boolean => !r.media.some((m) => m.startsWith('container')) && ruleApplies(r, { w: view.w, h: view.h });
  const find = (sel: string, prop: string): string | null => {
    let v: string | null = null;
    for (const s of inPov ? [sel, pov(sel)] : [sel]) for (const r of RULES) if (r.sel.includes(s) && holds(r)) v = declIn(r.body, prop) ?? v;
    return v;
  };
  const px = (expr: string): number => {
    let s = expr;
    while (s.includes('var(')) s = s.replace(/var\((--[\w-]+)\)/, (_, n: string) => {
      if (n === '--cx-ui-scale') return String(view.ui ?? 1);
      const v = find(ROOT, n);
      if (v === null) throw new Error(`${n} is not declared`);
      return `(${v})`;
    }).replace(/var\(--cx-ui-scale, 1\)/, String(view.ui ?? 1));
    s = s.replace(/env\([^)]*\)/g, '0')
      .replace(/([\d.]+)cqh/g, (_, n) => String(Number(n) * stage.h / 100))
      .replace(/([\d.]+)vh/g, (_, n) => String(Number(n) * view.h / 100))
      .replace(/([\d.]+)vw/g, (_, n) => String(Number(n) * view.w / 100))
      .replace(/([\d.]+)%/g, (_, n) => String(Number(n) * stage.w / 100))
      .replace(/([\d.]+)px/g, '$1').replace(/\bcalc\(/g, '(').replace(/\b(min|max)\(/g, 'Math.$1(');
    if (/[a-z]/i.test(s.replace(/Math\.(min|max)/g, ''))) throw new Error(`an unread length "${expr}" -> "${s}"`);
    return Number(new Function(`return (${s})`)());
  };
  const inset = find(DOCK, 'bottom') ?? /^auto 0 (.+)$/s.exec(find(DOCK, 'inset')!)![1]!;
  const w = px(find(DOCK, 'width')!), zoom = px('var(--arc-scale)');
  const rows = find(BAR, 'grid-template-rows')!.split(' ').reduce((sum, r) => sum + parseFloat(r), 0);
  const h = (rows + 10 + 2) * zoom;                                             // the padding's foot and the two borders
  const foot = stage.y + stage.h;
  return { bar: { x: stage.x + (stage.w - w) / 2, y: foot - px(inset) - h, w, h }, toastFoot: foot - px(find(TOAST, 'bottom')!) };
}

const hudBox = (view: View, group: 'stance' | 'ammo'): Box => {
  const stage = stageOf(view), r = hudGroupRects({ width: stage.w, height: stage.h }, defaultHudPreferences())[group];
  return { x: stage.x + r.x, y: stage.y + r.y, w: r.w, h: r.h };
};
const meet = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const SIZES: View[] = [{ w: 1600, h: 900 }, { w: 1280, h: 720 }, { w: 1920, h: 1080 }];
const VIEWS = SIZES.flatMap((v) => [v, { ...v, full: true }]);
const name = (v: View): string => `${v.w}x${v.h}${v.full ? ' full screen' : ''}`;

describe("REPLAY-BAR-CLEAR: the viewer's bar in the player's view (browser adaptation)", () => {
  it('computes the bar the 1600x900 picture shows, and that bar covers the stance word', () => {
    const { bar } = placed(SIZES[0]!, false);
    expect(Math.abs(bar.x - 349)).toBeLessThan(2);
    expect(Math.abs(bar.x + bar.w - 1251)).toBeLessThan(2);
    expect(Math.abs(bar.y - 643)).toBeLessThan(3);
    expect(Math.abs(bar.y + bar.h - 770)).toBeLessThan(3);
    expect(meet(bar, hudBox(SIZES[0]!, 'stance'))).toBe(true);
  });
  it.each(VIEWS.map((v) => [name(v), v] as const))('leaves the stance word and the magazines line free at %s', (_, v) => {
    const { bar } = placed(v, true);
    expect(meet(bar, hudBox(v, 'stance'))).toBe(false);
    expect(meet(bar, hudBox(v, 'ammo'))).toBe(false);
    expect(bar.y).toBeGreaterThan(stageOf(v).y);
  });
  it('leaves the stance word free at the larger interface sizes', () => {
    for (const v of VIEWS) for (const ui of [1.15, 1.3]) expect(meet(placed({ ...v, ui }, true).bar, hudBox(v, 'stance')), `${name(v)} ${ui}`).toBe(false);
  });
  it("lifts the seek's message with the bar", () => {
    for (const v of VIEWS) {
      const out = placed(v, false), own = placed(v, true);
      expect(out.toastFoot - own.toastFoot, name(v)).toBeCloseTo(out.bar.y - own.bar.y, 5);
    }
  });
  it("keeps the bar's size, and on a phone its place too", () => {
    for (const v of VIEWS) expect([placed(v, true).bar.w, placed(v, true).bar.h]).toEqual([placed(v, false).bar.w, placed(v, false).bar.h]);
    for (const v of [{ w: 844, h: 390 }, { w: 390, h: 844 }]) expect(placed(v, true)).toEqual(placed(v, false));
  });
});
