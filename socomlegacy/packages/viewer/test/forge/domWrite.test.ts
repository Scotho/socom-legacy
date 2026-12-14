// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { orderChildren, setAttr, setHidden } from '../../src/forge/domWrite';

/**
 * The page's per-frame DOM writes (the axis widget, the crosshair, the preview's timeline): an unchanged value is not
 * written, so a still frame dirties no style and paints nothing (a browser cost, not the game's).
 */
const records = (target: Node, run: () => void): number => {
  const mo = new MutationObserver(() => {});
  mo.observe(target, { subtree: true, attributes: true, childList: true });
  run();
  const n = mo.takeRecords().length;
  mo.disconnect();
  return n;
};

describe('domWrite', () => {
  it('writes an attribute only when it changes', () => {
    const e = document.createElement('div');
    expect(records(e, () => setAttr(e, 'x1', '40'))).toBe(1);
    expect(records(e, () => setAttr(e, 'x1', '40'))).toBe(0);
    expect(records(e, () => setAttr(e, 'x1', '41'))).toBe(1);
    expect(e.getAttribute('x1')).toBe('41');
  });

  it('writes hidden only when it changes', () => {
    const e = document.createElement('div');
    expect(records(e, () => setHidden(e, true))).toBe(1);
    expect(records(e, () => setHidden(e, true))).toBe(0);
    expect(records(e, () => setHidden(e, false))).toBe(1);
    expect(e.hidden).toBe(false);
  });

  it('moves children only when their order changes', () => {
    const p = document.createElement('div');
    const [a, b, c] = ['a', 'b', 'c'].map((id) => { const x = document.createElement('i'); x.id = id; p.append(x); return x; });
    expect(records(p, () => orderChildren(p, [a!, b!, c!]))).toBe(0);
    orderChildren(p, [c!, a!, b!]);
    expect([...p.children].map((x) => x.id)).toEqual(['c', 'a', 'b']);
    expect(records(p, () => orderChildren(p, [c!, a!, b!]))).toBe(0);
  });

  it('keeps other children before the ordered ones', () => {
    const p = document.createElement('div');
    const line = document.createElement('hr');
    const a = document.createElement('i'), b = document.createElement('b');
    p.append(line, a, b);
    orderChildren(p, [b, a]);
    expect([...p.children]).toEqual([line, b, a]);
  });
});
