import { describe, expect, it } from 'vitest';
import { PAGE_RULES, SIGNIN_RULES, TIERS, at, declsOf, fontSizeOf, rem, ruleApplies, type MediaEnv } from './cascade';

/**
 * LATER 284 (ii) and (iii) (the modern UI on phones; product track: a browser adaptation, the launcher's layout, nothing of
 * the game), read from the sheet's rules (`src/console/console.css`) by the cascade reader (`./cascade`), as LR-46's type
 * test does; the e2e specs (`e2e/launcherPhoneLandscape284.spec.ts`, `e2e/launcherPhoneOsk284.spec.ts`) measure the same
 * in a browser on a box. The review's findings (cx-284, 2026-11-30):
 * - (ii) a short landscape wider than 760 px (844x390, 780x360) takes the compact dialog's TYPE too -- the title, the keys
 *   and the word keys -- not only its padding: the later `(width > 760px)` sizes must not win there (finding 2).
 * - (iii) the launcher's keyboard hidden on touch is the phone layouts' rule only (portrait under 760 px, the short
 *   landscape), never a tablet's (a coarse 1024x1366 keeps it; finding 3).
 */
const SCALE = 1.08;
function fontSize(sel: string, env: MediaEnv): string | null {
  for (const tier of TIERS) {
    let v: string | null = null;
    for (const r of tier) {
      if (!r.sel.includes(sel) || !ruleApplies(r, env)) continue;
      for (const [n, d] of declsOf(r.body)) {
        const x = n === 'font-size' ? d : n === 'font' ? fontSizeOf(d) : null;
        if (x) v = x;
      }
    }
    if (v) return v;
  }
  return null;
}

describe('LATER 284 (ii): a short landscape wider than 760 px takes the compact dialog type', () => {
  for (const [w, h] of [[844, 390], [780, 360]] as const) {
    it(`at ${w}x${h} (coarse): title 2.75rem, keys 1.125rem, word keys 0.8125rem, times the token`, () => {
      const env: MediaEnv = { w, h, pointer: 'coarse' };
      const a = at(w, h, 0);
      expect(rem(fontSize('.cx-dialog__title', env)!, a)).toBeCloseTo(2.75 * SCALE, 6);
      expect(rem(fontSize('.cx-osk__key', env)!, a)).toBeCloseTo(1.125 * SCALE, 6);
      expect(rem(fontSize('.cx-osk__key.is-word', env)!, a)).toBeCloseTo(0.8125 * SCALE, 6);
    });
  }
  it('a desktop above the phone rule keeps the desktop type (1280x800)', () => {
    const env: MediaEnv = { w: 1280, h: 800 };
    const a = at(1280, 800, 0);
    expect(rem(fontSize('.cx-dialog__title', env)!, a)).toBeCloseTo(3.5 * SCALE, 6);
    expect(rem(fontSize('.cx-osk__key', env)!, a)).toBeCloseTo(1.5 * SCALE, 6);
    expect(rem(fontSize('.cx-osk__key.is-word', env)!, a)).toBeCloseTo(1.125 * SCALE, 6);
  });
});

describe('LATER 284 (iii): the launcher keyboard hidden on touch only in the phone layouts', () => {
  const hiding = PAGE_RULES.filter((r) => r.sel.some((s) => /:not\(\[data-input="pad"\]\)(:not\([^)]*\))*\s+\.cx-osk$/.test(s) && !s.includes('[data-own-keys]')) && /display:\s*none/.test(r.body));   // LATER 3236's, by its button: `./ownKeys.test.ts`
  const hidden = (env: MediaEnv): boolean => hiding.some((r) => ruleApplies(r, env));
  it('the sheet has the rule', () => { expect(hiding.length).toBeGreaterThan(0); });
  // box osk284-2940b9060: hiding the keyboard AT the press reflowed the dialog under the finger and the tap's click landed on
  // the persona tile above the field; every hiding rule waits out the press's hold (`src/console/input.ts` OSK_HOLD_ATTR).
  it('every hiding rule waits for the press that turned the mode pointer (not while data-osk-hold)', () => {
    for (const r of hiding) expect(r.sel.every((s) => s.includes(':not([data-osk-hold])'))).toBe(true);
  });
  it('a touch phone, portrait (390x844) and short landscape (844x390): hidden unless a pad', () => {
    expect(hidden({ w: 390, h: 844, pointer: 'coarse' })).toBe(true);
    expect(hidden({ w: 844, h: 390, pointer: 'coarse' })).toBe(true);
  });
  it('a touch tablet (1024x1366, 1366x1024) keeps the keyboard (Search, the text field; the sign-in: below)', () => {
    expect(hidden({ w: 1024, h: 1366, pointer: 'coarse' })).toBe(false);
    expect(hidden({ w: 1366, h: 1024, pointer: 'coarse' })).toBe(false);
  });
  it('a fine pointer at a phone size keeps it (a narrow desktop window)', () => {
    expect(hidden({ w: 390, h: 844, pointer: 'fine' })).toBe(false);
    expect(hidden({ w: 844, h: 390, pointer: 'fine' })).toBe(false);
  });
});

/**
 * LATER 2966: the sign-in's own sheet (`src/console/signIn.css`) outranks those rules, which no unit test read, and the owner
 * accepted what it does on 2026-12-22 ("tablet should use their own keyboards, for sure"; "that one sounds good").
 */
describe('LATER 2966: the sign-in sheet', () => {
  const last = (sel: string, prop: string, env: MediaEnv): string | null => {
    let v: string | null = null;
    for (const r of SIGNIN_RULES) if (r.sel.includes(sel) && ruleApplies(r, env)) for (const [n, d] of declsOf(r.body)) if (n === prop) v = d;
    return v;
  };
  it('its on-screen keyboard is a pad\'s only, at every size, and waits for the press that turned the mode', () => {
    const hiding = SIGNIN_RULES.filter((r) => r.sel.some((s) => s.endsWith(' .cx-signin .cx-osk')) && /display:\s*none/.test(r.body));
    expect(hiding.map((r) => [r.sel, r.media])).toEqual([[[':root[data-console]:not([data-input="pad"]):not([data-osk-hold]) .cx-signin .cx-osk'], []]]);
  });
  it('its keys are 38 px or 2.9rem and its bar thin, on a phone as elsewhere', () => {
    for (const env of [{ w: 390, h: 844 }, { w: 844, h: 390 }, { w: 1024, h: 1366 }] as MediaEnv[]) {
      expect(last('.cx-signin .cx-osk__key', 'min-height', env)).toBe('max(38px, 2.9rem)');
      expect(last('.cx-signin.s2u-sheet', 'scrollbar-width', env)).toBe('thin');
    }
  });
});
