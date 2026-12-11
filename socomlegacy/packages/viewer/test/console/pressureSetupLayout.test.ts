// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRESSURE_SPLIT_PS2_MARK, pressureSetupHtml, splitCaption, type PressureSetupEnv } from '../../src/console/render/pressureSetup';

/**
 * DS3-SXS UI, the controller's render of 98b82d9419 (Chrome, 1568x741): the Test step stretched its meters down the pane,
 * the pane ran over the footer, "Triangle" was clipped by its track, the meters used a third of the pane, and the split's
 * words could collide with the PS2 mark at a low split. What jsdom can see is pinned here: the markup (no inline heights,
 * a label column, the words off the track) and the stylesheet's block (the pane bounded and scrolling on its own, its
 * children never stretched, the label column fixed, the widths). The look is the controller's browser check.
 */
const DS3 = 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)';
const base: PressureSetupEnv = {
  hid: true, windows: true, padIds: [DS3], status: 'pressure', mode: 'sxs', triangle: 0.15, r1: 0, stance: 'separate', diag: '',
  split: 0.3, lastPress: null,
};
const dom = (html: string): HTMLElement => { const d = document.createElement('div'); d.innerHTML = html; return d; };
const CSS = readFileSync(resolve(__dirname, '../../src/console/console.css'), 'utf8');
/** The declarations of the last rule whose selector list includes `selector` exactly. */
function rule(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const all = [...CSS.matchAll(new RegExp(`(?:^|[},])\\s*[^{}]*${esc}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, 'g'))];
  expect(all.length, `no rule for ${selector}`).toBeGreaterThan(0);
  return all[all.length - 1]![1]!;
}

describe('the Test step\'s markup', () => {
  it('no inline height anywhere on the screen, at any step', () => {
    for (let i = 0; i < 8; i++) expect(dom(pressureSetupHtml(base, i)).innerHTML).not.toMatch(/style="[^"]*height/);
  });
  it('each meter has its name in a label column of its own, beside the track', () => {
    const d = dom(pressureSetupHtml(base, 6));
    for (const m of d.querySelectorAll<HTMLElement>('[role="meter"]')) {
      expect(m.firstElementChild?.classList.contains('cx-pss__meter-name')).toBe(true);
      expect(m.querySelector('.cx-pss__meter-name .cx-pss__meter-track')).toBeNull();
    }
    expect(d.querySelector('[aria-label="Triangle pressure"] .cx-pss__meter-name')?.textContent).toBe('Triangle');
  });
  it('the split\'s words sit in a caption off the track, the PS2 label alone on it (no collision at any split)', () => {
    for (const split of [0.05, 0.3, 0.95]) {
      const m = dom(pressureSetupHtml({ ...base, split }, 6)).querySelector<HTMLElement>('[aria-label="Triangle pressure"]')!;
      const onTrack = [...m.querySelectorAll<HTMLElement>('.cx-pss__meter-track .cx-pss__mark')].map((x) => x.textContent ?? '').filter(Boolean);
      expect(onTrack).toEqual([PRESSURE_SPLIT_PS2_MARK]);
      expect(m.querySelector('.cx-pss__meter-key')?.textContent).toBe(splitCaption(split));
    }
    expect(splitCaption(0.05)).toBe('Crouch under 5% · Prone from 5%');
  });
});

describe('the stylesheet (the setup screen\'s blocks)', () => {
  it('the body\'s one row is bounded, and both panes fill it and scroll on their own', () => {
    expect(rule('.cx-screen[data-key="pressure-setup"] .cx-pss__body')).toMatch(/grid-template-rows:\s*minmax\(0,\s*1fr\)/);
    expect(rule('.cx-screen[data-key="pressure-setup"] .cx-pss__body')).toMatch(/align-items:\s*stretch/);
    for (const pane of ['.cx-pss__detail', '.cx-pss__rail']) {
      const r = rule(pane);
      expect(r).toMatch(/overflow-y:\s*auto/);
      expect(r).toMatch(/min-height:\s*0/);
    }
  });
  it('the detail\'s children stack at their own height (none grows into the pane)', () => {
    expect(rule('.cx-pss__detail > *')).toMatch(/flex:\s*none/);
    expect(rule('.cx-pss__detail .cx-pss__meter')).toMatch(/flex:\s*none/);
  });
  it('the label column is fixed and wide enough for "Triangle"', () => {
    const cols = rule('.cx-pss__detail .cx-pss__meter').match(/grid-template-columns:\s*([0-9.]+)rem/);
    expect(cols).not.toBeNull();
    expect(Number(cols![1])).toBeGreaterThanOrEqual(6);
  });
  it('the meters and the slider grow with the pane to 60rem; prose stays at 72ch', () => {
    expect(rule('.cx-pss__detail .cx-pss__meters')).toMatch(/max-width:\s*60rem/);
    expect(rule('.cx-pss__detail .cx-pss__split')).toMatch(/max-width:\s*60rem/);
    expect(rule('.cx-pss__detail p')).toMatch(/max-width:\s*72ch/);
  });
});

describe('the delta review of ac1b19e934', () => {
  const SEL = '.cx-screen[data-key="pressure-setup"] .cx-pss__body';
  /** Each `@media (width <= 760px)` block's text, with where it starts. */
  const narrow = (): { at: number; text: string }[] => {
    const out: { at: number; text: string }[] = [];
    for (const m of CSS.matchAll(/@media \(width <= 760px\) \{/g)) {
      let depth = 1, i = m.index! + m[0].length;
      while (depth > 0 && i < CSS.length) { if (CSS[i] === '{') depth++; else if (CSS[i] === '}') depth--; i++; }
      out.push({ at: m.index!, text: CSS.slice(m.index!, i) });
    }
    return out;
  };
  it('stacked under 760px, the rail keeps its own height and the detail takes the bounded row (after the bounded rule)', () => {
    const bounded = CSS.lastIndexOf(`${SEL} { grid-template-rows: minmax(0, 1fr)`);
    expect(bounded).toBeGreaterThan(0);
    const after = narrow().filter((b) => b.at > bounded && b.text.includes(SEL));
    expect(after.length).toBeGreaterThan(0);
    const last = after[after.length - 1]!.text;
    const decl = last.slice(last.indexOf(SEL)).match(/\{([^}]*)\}/)![1]!;
    expect(decl).toMatch(/grid-template-rows:\s*auto minmax\(0,\s*1fr\)/);
  });
  it('the label column fits "Crouch / prone split" on one line: 10rem, for the meters and the split alike', () => {
    for (const sel of ['.cx-pss__detail .cx-pss__meter', '.cx-pss__detail .cx-pss__split']) {
      const cols = rule(sel).match(/grid-template-columns:\s*([0-9.]+)rem/);
      expect(Number(cols?.[1])).toBe(10);
    }
  });
});
