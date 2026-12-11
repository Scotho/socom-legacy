import { describe, expect, it } from 'vitest';
import { encodeHistoryStep, History, HISTORY_START_LABEL, historyList, historyMoveTo } from '../../src/forge/history';

/**
 * The History panel's list and its jump (the Forge's owner, 2026-12-08: "can we add a history panel for all of our actions"): every step
 * held, oldest first, the one shown now marked; a jump moves the pointer as that many undos or redos would.
 */
const step = (text: string, label: string, agent = false): string =>
  encodeHistoryStep(text, [], { label, actor: agent ? { kind: 'agent', sessionId: null } : { kind: 'human' }, domain: 'layout' });

const made = (): History<string> => {
  const h = new History<string>('', 50);
  h.reset(step('a', 'ignored'));
  h.record(step('b', 'Place spawn A'));
  h.record(step('c', 'Move door'));
  h.record(step('d', 'Delete turret', true));
  return h;
};

describe('history panel', () => {
  it('lists every step, oldest first, the first named as the start', () => {
    const { steps, at } = historyList(made());
    expect(steps.map((s) => s.caption)).toEqual([HISTORY_START_LABEL, 'Place spawn A', 'Move door', 'Delete turret (agent)']);
    expect(at).toBe(3);
  });

  it('keeps the redo branch after the step shown now', () => {
    const h = made();
    h.undo();
    h.undo();
    const { steps, at } = historyList(h);
    expect(steps).toHaveLength(4);
    expect(at).toBe(1);
  });

  it('jumps back and forward to a step', () => {
    const h = made();
    const back = historyMoveTo(h, 1);
    expect(back).toBe(step('b', 'Place spawn A'));
    expect(historyList(h).at).toBe(1);
    const fwd = historyMoveTo(h, 3);
    expect(fwd).toBe(step('d', 'Delete turret', true));
    expect(historyList(h).at).toBe(3);
  });

  it('does nothing at the step shown now, out of range, or while busy', () => {
    const h = made();
    expect(historyMoveTo(h, 3)).toBeNull();
    expect(historyMoveTo(h, 9)).toBeNull();
    expect(historyMoveTo(h, -1)).toBeNull();
    expect(historyMoveTo(h, 0, true)).toBeNull();
    expect(historyList(h).at).toBe(3);
  });
});
