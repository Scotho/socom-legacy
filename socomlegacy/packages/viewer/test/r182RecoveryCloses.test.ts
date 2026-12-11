// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { armoryRoundHooks } from '../src/armoryGlue';
import { TalkInput, VOICE_TALK_LOCKOUT_READING } from '../src/voice/talkInput';

/**
 * R185(a) (the controller; Codex cx-r182-delta's blocking finding): how many FORCED Chat-menu closes each recovery event
 * makes on the page, pinned against the original, so `mapTransitionRecovery.spec`'s hold bound
 * (`RECOVERY_HOLD_BOUND_S` there) fails on ONE CLOSE TOO MANY instead of waiting it out.
 *
 * The original (reading, reviewed by R182's Fable and Codex reviews): each forced close is r0004's `FUN_002d1d20`
 * (D4:L181738-), 0.3 s ADDED to the TeamCommand timer (`FUN_00236a50(0.3, menu, 0)`, D4:L91006-91022):
 * - a round start's HUD reset: `FUN_002a94f0` (D4:L158047-158050) -> `FUN_001fb790`'s close (D4:L62857) -- ONE;
 * - a level leave (the page's `abandoned`): `FUN_001f1bb0` (D4:L58438) -> `FUN_002adaa0` (D4:L160543) -> `FUN_001fb790`
 *   (D4:L62857) -- ONE.
 * The page: the room's `roundStart` -> `NetPage` `deps.newRound` (once); its `abandoned` -> `deps.abandoned` OR
 * `deps.newRound` (never both); each -> `armoryRoundHooks` -> `clearAir` once -> `main.ts` `clearAir` -> `taunts.reset()`
 * once -> `TalkInput.closeMenu` -> one 0.3 s. So a map change's recovery (an abandon, then a round start) holds at most
 * 2 x 0.3 s. Unit test and source checks; no browser.
 */
const src = (f: string): string => readFileSync(resolve(import.meta.dirname, '../src', f), 'utf-8');
const count = (s: string, needle: string): number => s.split(needle).length - 1;

/** The body of the one arrow hook `name: () => { ... }` in `s`, braces matched. */
function hookBody(s: string, name: string): string {
  const head = `  ${name}: () => {`;
  const at = s.indexOf(head);
  expect(at, `a ${name} hook`).toBeGreaterThanOrEqual(0);
  expect(s.indexOf(head, at + 1), `one ${name} hook`).toBe(-1);
  let depth = 1, i = at + head.length;
  const from = i;
  for (; i < s.length && depth > 0; i++) { if (s[i] === '{') depth++; else if (s[i] === '}') depth--; }
  return s.slice(from, i - 1);
}

describe('R185(a): one forced close per recovery event, as the original', () => {
  it('armoryRoundHooks: a round start and an abandon each clear the air ONCE (one close each)', () => {
    let airs = 0;
    const hooks = armoryRoundHooks({ clearDecals: () => {}, clearAir: () => { airs++; }, send: { drop: () => {}, flush: () => {} }, closeArmory: () => {} });
    hooks.newRound(); expect(airs).toBe(1);
    hooks.abandoned(); expect(airs).toBe(2);
  });

  it("main.ts's clearAir closes the Chat menu exactly once (taunts.reset), with the hold", () => {
    const body = hookBody(src('main.ts'), 'clearAir');
    expect(count(body, 'taunts.reset(')).toBe(1);
    expect(body).toContain('taunts.reset()');                       // no { hold: false }: the original's close holds
  });

  it("NetPage: the room's abandoned runs abandoned OR newRound, never both; its roundStart runs newRound once", () => {
    const net = src('netPage.ts');
    const ab = net.slice(net.indexOf("case 'abandoned':"), net.indexOf("case 'abandoned':") + 200);
    expect(ab).toContain('if (this.deps.abandoned) this.deps.abandoned(); else this.deps.newRound?.();');
    expect(count(net, 'this.deps.newRound?.()')).toBe(2);           // the roundStart's one, the abandoned fallback's one
    expect(count(net, 'this.deps.abandoned()')).toBe(1);
  });

  it('each close holds 0.3 s and two stack to 0.6 s (the bound the spec asserts, plus a frame)', () => {
    expect(VOICE_TALK_LOCKOUT_READING.menuClose).toBe(0.3);         // FUN_002d1d20's 0x3e99999a
    const t = new TalkInput({ send: () => {}, custom: () => [], sound: () => {}, unsupported: () => {} });
    t.closeMenu(10); expect(t.holdLeft(10)).toBeCloseTo(0.3, 6);
    t.closeMenu(10); expect(t.holdLeft(10)).toBeCloseTo(0.6, 6);    // the abandon's then the round start's, at once
    t.closeMenu(10); expect(t.holdLeft(10)).toBeGreaterThan(2 * 0.3 + 1 / 60);   // a THIRD close: 0.9 s
  });

  it('forcedHeldCloses counts every close that added the hold (the spec bounds a recovery by it), not a hold: false one', () => {
    const t = new TalkInput({ send: () => {}, custom: () => [], sound: () => {}, unsupported: () => {} });
    expect(t.forcedHeldCloses()).toBe(0);
    t.closeMenu(10); t.closeMenu(10.05);
    expect(t.forcedHeldCloses()).toBe(2);                           // the abandon's, the round start's
    t.closeMenu(11, false);                                          // a browser tool's close: no hold, not counted
    expect(t.forcedHeldCloses()).toBe(2);
    t.closeMenu(30);                                                  // long after: still counted (elapsed time hides none)
    expect(t.forcedHeldCloses()).toBe(3);
  });
});
