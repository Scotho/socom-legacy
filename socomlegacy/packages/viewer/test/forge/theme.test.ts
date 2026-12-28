// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CUSTOM_TOKENS, exportCustomTheme, importCustomTheme, tokenValueOk } from '../../src/forge/theme';

/** Preferences > Appearance's custom theme file (`../../src/forge/theme`; the Forge's owner (crispy, OT.R112), 2026-11-25: import/export as JSON). */
describe('the custom theme file', () => {
  it('exports its base and its own values, and reads them back', () => {
    const text = exportCustomTheme({ base: 'light', vars: { '--fx-gold': '#d63384', '--fx-radius': '10px' } });
    const r = importCustomTheme(text);
    expect(r).toEqual({ ok: true, theme: { base: 'light', vars: { '--fx-gold': '#d63384', '--fx-radius': '10px' } }, dropped: 0 });
  });

  it('drops an unknown token or a bad value, and refuses a file that is not a theme', () => {
    const r = importCustomTheme(JSON.stringify({ kind: 'forge-theme', version: 1, base: 'nope', vars: { '--fx-gold': 'red; x', '--fx-nope': '#fff', '--fx-bg': '#101010' } }));
    expect(r).toEqual({ ok: true, theme: { base: 'dark', vars: { '--fx-bg': '#101010' } }, dropped: 2 });
    expect(importCustomTheme('{').ok).toBe(false);
    expect(importCustomTheme(JSON.stringify({ base: 'dark', vars: {} })).ok).toBe(false);
  });

  it('takes colours and px lengths only, nothing that would close the declaration', () => {
    const colour = CUSTOM_TOKENS.find((t) => t.kind === 'colour')!, length = CUSTOM_TOKENS.find((t) => t.kind === 'length')!;
    for (const v of ['#abc', '#aabbccdd', 'rgb(1, 2, 3)', 'hsl(200 50% 40%)', 'transparent']) expect(tokenValueOk(colour, v)).toBe(true);
    for (const v of ['', 'red;', '#fff}', 'url(x)<', '6px']) expect(tokenValueOk(colour, v)).toBe(false);
    expect([tokenValueOk(length, '6px'), tokenValueOk(length, '6'), tokenValueOk(length, '1em')]).toEqual([true, false, false]);
  });

  // LATER 3313 (the Forge review of 2026-12-22, row 50; a browser adaptation: the editor's own themes, no game value). A colour
  // token took anything that began as a colour function and ended in a bracket, so a shared theme file could carry
  // something else beside the colour, and the editor then fetched from another site whenever that theme was drawn. A
  // colour is ONE colour and nothing more: a hex value, a plain word, or one colour function that is the whole value,
  // in which only colours may be named.
  it('a colour is one colour and nothing more, in a theme file and in a stored theme', () => {
    const colour = CUSTOM_TOKENS.find((t) => t.kind === 'colour')!;
    // What a person's theme holds today still passes, a colour mixed from two colours with it.
    for (const v of ['#abc', '#aabbccdd', 'rgb(1, 2, 3)', 'rgba(1, 2, 3, 0.5)', 'rgb(1 2 3 / 50%)', 'hsl(200 50% 40%)', 'hsla(200, 50%, 40%, 0.5)',
      'oklch(0.7 0.1 200)', 'color-mix(in srgb, rgb(1 2 3) 50%, #fff)', 'color-mix(in oklch, #abc, hsl(1 2% 3%))', 'transparent', 'RGB(1,2,3)']) {
      expect(tokenValueOk(colour, v), v).toBe(true);
    }
    // Anything beside the colour, after it or inside it, is refused: a second value, another function of any name, text in quotes.
    for (const v of ['rgb(1,2,3) rgb(4,5,6)', 'rgb(1,2,3) other(x)', 'rgb(1,2,3) url(x)', 'rgb(other(x))', 'rgb(var(--x))', 'color-mix(in srgb, url(x), #fff)',
      'rgb(1,2,3)x', 'rgb(1,2,3) x', 'x rgb(1,2,3)', 'rgb("x")', "rgb('x')", 'rgb(1,2,3', 'rgb(1,2,3))', 'xrgb(1,2,3)', 'rgb(1,2,3)()', 'url(x)', 'other(x)', 'rgb()rgb()']) {
      expect(tokenValueOk(colour, v), v).toBe(false);
    }
    // The file's reader drops such a value and counts it, keeping the honest ones beside it.
    const r = importCustomTheme(JSON.stringify({ kind: 'forge-theme', version: 1, base: 'dark', vars: { '--fx-bg': 'rgb(1,2,3) other(x)', '--fx-gold': 'rgb(4, 5, 6)' } }));
    expect(r).toEqual({ ok: true, theme: { base: 'dark', vars: { '--fx-gold': 'rgb(4, 5, 6)' } }, dropped: 1 });
  });
});
