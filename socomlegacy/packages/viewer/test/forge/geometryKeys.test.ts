import { describe, expect, it } from 'vitest';
import { forgeKeyAction, type ForgeKeyState } from '../../src/forge/keys';
import type { ShortcutScope } from '../../src/forge/shortcuts';

/**
 * Geometry mode's keys: while it is on, the page answers only the General commands (`../../src/forge/shortcuts`), and
 * never a key Geometry mode has a command on in its mode or tool now (the Forge's owner (crispy, OT.R112), 2026-11-20: V, P and M given to the
 * geometry modes). Off, the page's map is as it was.
 */
const state: ForgeKeyState = { typing: false, match: false, menu: false, card: false, playing: false, pointerLocked: false, leased: false };
const key = (code: string, mods: { shiftKey?: boolean; ctrlKey?: boolean } = {}) =>
  ({ code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...mods });
const geo = (...scopes: ShortcutScope[]): ForgeKeyState => ({ ...state, geometry: true, geometryScopes: scopes });

describe('the keys in Geometry mode', () => {
  it('the number keys, delete, Escape, group and copy are not the page\'s', () => {
    const on = geo('geo:edge');
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit0', 'Delete', 'Backspace', 'Escape', 'KeyG', 'BracketLeft', 'Comma']) {
      expect(forgeKeyAction(key(code), on), code).toBeNull();
    }
    for (const code of ['KeyD', 'KeyC', 'KeyV', 'KeyX']) expect(forgeKeyAction(key(code, { ctrlKey: true }), on), code).toBeNull();
  });

  it('the General commands stay the page\'s: undo, redo, saves, the gizmo, the docks', () => {
    const on = geo('geo:object');
    expect(forgeKeyAction(key('KeyZ', { ctrlKey: true }), on)).toBe('undo');
    expect(forgeKeyAction(key('KeyY', { ctrlKey: true }), on)).toBe('redo');
    expect(forgeKeyAction(key('KeyS', { ctrlKey: true }), on)).toBe('saves');
    for (const [code, a] of [['KeyW', 'translate'], ['KeyE', 'rotate'], ['KeyR', 'scale'], ['KeyQ', 'space'], ['KeyH', 'hide'], ['KeyU', 'unhideAll']] as const) {
      expect(forgeKeyAction(key(code), on), code).toBe(a);
    }
    expect(forgeKeyAction(key('KeyH', { shiftKey: true }), on), 'the quick hide works in Geometry mode too').toBe('hideOthers');
  });

  it('while the camera flies (RMB held), no Ctrl+ or Shift+ command runs but undo and redo', () => {
    // The Forge's owner (crispy, OT.R112), 2026-12-05: "when I am in rmb(flying), disable all the ctrl + key and shift + key commands that do
    // any sort of selection or anything like that. they conflict" -- Shift is the fly boost, held under the fly keys.
    for (const s of [geo('geo:object'), geo('geo:face'), state]) {
      const flying = { ...s, navigating: true };
      for (const [code, mods] of [['KeyH', { shiftKey: true }], ['KeyG', { shiftKey: true }], ['KeyA', { ctrlKey: true }], ['KeyS', { ctrlKey: true }],
        ['KeyO', { ctrlKey: true }], ['KeyI', { ctrlKey: true }], ['KeyD', { ctrlKey: true }]] as const) {
        expect(forgeKeyAction(key(code, mods), flying), `${JSON.stringify(mods)} ${code}`).toBeNull();
      }
      expect(forgeKeyAction(key('KeyZ', { ctrlKey: true }), flying)).toBe('undo');
      expect(forgeKeyAction(key('KeyY', { ctrlKey: true }), flying)).toBe('redo');
      expect(forgeKeyAction(key('KeyZ', { ctrlKey: true, shiftKey: true }), flying)).toBe('redo');
    }
    expect(forgeKeyAction(key('KeyH', { shiftKey: true }), state), 'not flying: Shift+H isolates as ever').toBe('hideOthers');
    expect(forgeKeyAction(key('KeyS', { ctrlKey: true }), state), 'not flying: Ctrl+S as ever').toBe('saves');
  });

  it('Shift+A frames nothing, flying or not, in Geometry mode and out of it', () => {
    // The Forge's owner (crispy, OT.R112), 2026-12-05: "when I press shift then a it resets my camera ... shift + a when something is
    // selected ... just remove shift a as a map frame command" -- Shift is the fly boost and A the strafe.
    for (const s of [geo('geo:object'), geo('geo:face'), state]) {
      expect(forgeKeyAction(key('KeyA', { shiftKey: true }), { ...s, navigating: true })).toBeNull();
      expect(forgeKeyAction(key('KeyA', { shiftKey: true }), s)).toBeNull();
    }
  });

  it('V, P, M and F are Geometry mode\'s where it has them (Connect, Fill Hole, Merge, Quick Bevel / Flip)', () => {
    for (const code of ['KeyV', 'KeyP', 'KeyM', 'KeyF']) expect(forgeKeyAction(key(code), geo('geo:edge')), code).toBeNull();
    expect(forgeKeyAction(key('KeyF'), geo('geo:face')), 'F is Flip in Face mode').toBeNull();
    expect(forgeKeyAction(key('KeyM'), geo('geo:object')), 'M is Merge Meshes in Object mode').toBeNull();
  });

  it('off, the number keys are the page\'s tools again, and F frames', () => {
    expect(forgeKeyAction(key('Digit1'), state)).toEqual({ tool: 'select' });
    expect(forgeKeyAction(key('Delete'), state)).toBe('delete');
    expect(forgeKeyAction(key('KeyF'), state)).toBe('frame');
  });
});
