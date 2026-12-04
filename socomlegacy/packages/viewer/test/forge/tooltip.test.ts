import { describe, expect, it } from 'vitest';
import { tipParts } from '../../src/forge/tooltip';

// The Forge's tooltip in three lines (the Forge's owner (crispy, OT.R112), 2026-12-02: "Title/Main header (1 line + Bold), Short description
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
