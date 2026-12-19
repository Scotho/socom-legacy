// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { closeContextMenu, contextMenuOpen, contextRows, openContextMenu, preventBrowserMenu } from '../../src/forge/contextMenu';

/** Right-click menus (the Forge's owner (crispy, OT.R112), 2026-12-18): a browser adaptation, an editor's own menus; no original. */
describe('the Forge context menu', () => {
  it('drops rows not shown, and every rule at an end or beside another', () => {
    const a = { label: 'A', act: () => {} }, b = { label: 'B', act: () => {} };
    expect(contextRows(['rule', a, { label: 'X', act: () => {}, shown: false }, 'rule', 'rule', b, 'rule'])).toEqual([a, 'rule', b]);
    expect(contextRows([{ label: 'X', act: () => {}, shown: false }, 'rule'])).toEqual([]);
  });
  it('opens at the pointer, runs a row and closes; a disabled row does nothing', () => {
    const act = vi.fn(), off = vi.fn();
    const menu = openContextMenu(document, 10, 20, [{ label: 'Copy', act }, { label: 'Paste', act: off, enabled: () => false }])!;
    const rows = [...menu.querySelectorAll('button')];
    expect(rows.map((r) => r.textContent)).toEqual(['Copy', 'Paste']);
    expect(rows[1]!.disabled).toBe(true);
    rows[0]!.click();
    expect(act).toHaveBeenCalledOnce();
    expect(menu.isConnected).toBe(false);
  });
  it('one open at a time; Escape and closeContextMenu shut it; nothing to show opens nothing', () => {
    const first = openContextMenu(document, 0, 0, [{ label: 'A', act: () => {} }])!;
    const second = openContextMenu(document, 0, 0, [{ label: 'B', act: () => {} }])!;
    expect(first.isConnected).toBe(false);
    expect(contextMenuOpen()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(second.isConnected).toBe(false);
    expect(contextMenuOpen()).toBe(false);
    expect(openContextMenu(document, 0, 0, ['rule'])).toBeNull();
    openContextMenu(document, 0, 0, [{ label: 'C', act: () => {} }]);
    closeContextMenu();
    expect(document.querySelector('.fx-context-menu')).toBeNull();
  });
  it('the browser\'s own menu is refused everywhere but a text field', () => {
    const stop = preventBrowserMenu(document);
    const div = document.createElement('div'), input = document.createElement('input');
    document.body.append(div, input);
    const on = (t: Element): boolean => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); t.dispatchEvent(e); return e.defaultPrevented; };
    expect(on(div)).toBe(true);
    expect(on(input)).toBe(false);
    stop();
    expect(on(div)).toBe(false);
  });
});
