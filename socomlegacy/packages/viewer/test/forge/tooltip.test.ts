// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installTooltips, tipParts } from '../../src/forge/tooltip';

// The Forge's tooltip in three lines (the Forge's owner (OT.R112), 2026-12-02: "Title/Main header (1 line + Bold), Short description
// (1 line), Shortcut (1 line)"): each control's `title` as written, split.
describe('tipParts: a title split into its name, its words and its keys', () => {
  it('a tool: its visible name, its words, its key after the dot', () => {
    expect(tipParts('Place a team A spawn (SEALs) · 1', 'Spawn SEAL')).toEqual({ title: 'Spawn SEAL', description: 'Place a team A spawn (SEALs)', shortcut: '1' });
  });

  it('an icon-only button: its words’ first clause is its name; a pad’s button and a key are both its keys', () => {
    expect(tipParts('Undo · pad SELECT · Ctrl+Z', '')).toEqual({ title: 'Undo', description: '', shortcut: 'pad SELECT · Ctrl+Z' });
  });

  it('a name its words start with is not said twice; a bracketed key is taken out of the words', () => {
    expect(tipParts('Inset (Shift+I) the selected faces: shrunk in by a grid step', 'Inset')).toEqual({ title: 'Inset', description: 'the selected faces: shrunk in by a grid step', shortcut: 'Shift+I' });
  });

  it('words with a dot inside that are not keys stay words', () => {
    expect(tipParts('Delete · pad △ · Del', 'Delete').shortcut).toBe('pad △ · Del');
    expect(tipParts('Play the layout: an offline match · the gear (or a right-click): its settings', 'Play').shortcut).toBe('');
  });

  it('no keys: no shortcut line', () => {
    expect(tipParts('The disc map whose prop it is', 'Source')).toEqual({ title: 'Source', description: 'The disc map whose prop it is', shortcut: '' });
  });
});

// A list's words shown whole (2026-12-13: "right most of the info is clipped off. Make sure the tooltip shows all the
// modes"): words written as lines keep them, and the tooltip draws every one, not two.
describe('a tooltip whose words are a list', () => {
  it('keeps its lines', () => {
    expect(tipParts('How the pieces are spread:\nStretch: one\nRepeat: two', 'Fit')).toEqual({ title: 'Fit', description: 'How the pieces are spread:\nStretch: one\nRepeat: two', shortcut: '' });
  });

  it('is drawn whole, a line each; plain words keep the two-line cut', async () => {
    document.body.innerHTML = '<span id="a" title="Fit modes:\nStretch: one\nRepeat: two">Fit</span><span id="b" title="Plain words">B</span>';
    const undo = installTooltips(document);
    const tip = document.querySelector<HTMLElement>('.fx-tip')!;
    const over = async (id: string): Promise<void> => {
      document.getElementById(id)!.dispatchEvent(new Event('pointerover', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 500));
    };
    await over('a');
    expect(tip.hidden).toBe(false);
    expect(tip.classList.contains('is-list')).toBe(true);
    expect(tip.querySelector('.fx-tip-desc')!.textContent).toContain('\nRepeat: two');
    await over('b');
    expect(tip.classList.contains('is-list')).toBe(false);
    undo();
  });
});

// No tooltip cut (2026-12-13: "a lot of them are cut off with elipsis. they should not. they should show the full text"):
// every rule of the Forge's tooltips -- the one tooltip, the asset tile's, the brush's -- shows its words whole.
describe('the tooltips show their whole words', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const read = (f: string): string => readFileSync(resolve(here, '../../src/forge', f), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = (css: string): [string, string][] => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1]!.trim(), m[2]!] as [string, string]);
  it('no ellipsis, no line clamp, no hidden overflow on any tooltip rule', () => {
    const tipRules = [...rules(read('forge.css')), ...rules(read('assetPreview.css'))].filter(([sel]) => /\.fx-(?:tip|asset-tip|paint-tip)\b/.test(sel));
    expect(tipRules.length).toBeGreaterThan(3);
    const cut = tipRules.filter(([, body]) => /text-overflow:\s*ellipsis|line-clamp:\s*\d|overflow:\s*hidden/.test(body)).map(([sel]) => sel);
    expect(cut).toEqual([]);
  });
});
