import { describe, expect, it } from 'vitest';
import { SWITCH_POINTS_MAX, SWITCH_REACH_MAX } from '@s2u/creator-contracts';
import { emptyLayout, serializeLayout } from '../../src/forge/layout';
import { parseForgeLayout } from '../../src/forge/rulesAuthoring';
import { heldSwitchNumber } from '../../src/forge/switchFields';

/**
 * A switch's Reach, Height reach and Points held to what a layout's file takes before they are stored (the Forge review
 * of 2026-12-22, row 13; the editor's own fields, a browser adaptation). Each value failed first: the Inspector stored
 * any number, and one out of range stopped every autosave of the layout while it stood.
 */
describe('row 13: a switch\'s Reach, Height reach and Points are held to the file\'s limits before they are stored', () => {
  /** The layout with one switch carrying `field` at `value`: does a file take it? */
  const saves = (field: 'range' | 'elevation' | 'points', value: number): boolean => {
    const l = emptyLayout({ kind: 'blank', library: 'floor' });
    l.switches = [{ look: 'plate', at: [0, 0, 0], yaw: 0, script: { steps: [{ do: 'wait', seconds: 1 }] }, [field]: value }];
    try { parseForgeLayout(serializeLayout(l)); return true; } catch { return false; }
  };

  it('the fault, as the file sees it: 0, -2 and 600 are each refused where they were stored as typed', () => {
    for (const field of ['range', 'elevation'] as const) for (const v of [0, -2, 600]) expect(saves(field, v), `${field} ${v}`).toBe(false);
    for (const v of [-2, 600, 1.5]) expect(saves('points', v), `points ${v}`).toBe(false);
  });

  it.each([0, -2, 600, -1, 0.4, 250.5, 500, 1e9])('whatever is typed (%s), what is stored is a value the file takes', (typed) => {
    for (const field of ['range', 'elevation', 'points'] as const) {
      const held = heldSwitchNumber(field, typed);
      expect(held, field).not.toBeUndefined();
      if (held !== null) expect(saves(field, held as number), `${field} ${typed} -> ${held}`).toBe(true);
    }
  });

  it('Reach: 0 or less keeps the value before it; too much is the most a file takes; a good value is itself', () => {
    expect(heldSwitchNumber('range', 0)).toBeNull();
    expect(heldSwitchNumber('range', -2)).toBeNull();
    expect(heldSwitchNumber('range', 600)).toBe(SWITCH_REACH_MAX);
    expect(heldSwitchNumber('range', 250.5)).toBe(250.5);
    expect(heldSwitchNumber('range', '120')).toBe(120);
  });

  it('Height reach: 0 or less is -1, no height test (one wheel notch from -1 gave 0 or -2); too much is the most', () => {
    expect(heldSwitchNumber('elevation', 0)).toBe(-1);
    expect(heldSwitchNumber('elevation', -2)).toBe(-1);
    expect(heldSwitchNumber('elevation', -1)).toBe(-1);
    expect(heldSwitchNumber('elevation', 600)).toBe(SWITCH_REACH_MAX);
    expect(heldSwitchNumber('elevation', 80)).toBe(80);
  });

  it('Points: a whole number from 0 to the most a file takes', () => {
    expect(heldSwitchNumber('points', -2)).toBe(0);
    expect(heldSwitchNumber('points', 600)).toBe(SWITCH_POINTS_MAX);
    expect(heldSwitchNumber('points', 2.6)).toBe(3);
  });

  it('not a number clears the option, as before: the action\'s own value shows again', () => {
    for (const field of ['range', 'elevation', 'points'] as const) {
      expect(heldSwitchNumber(field, '')).toBeUndefined();
      expect(heldSwitchNumber(field, 'abc')).toBeUndefined();
      expect(heldSwitchNumber(field, Number.NaN)).toBeUndefined();
    }
  });
});
