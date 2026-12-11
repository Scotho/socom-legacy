import { describe, expect, it } from 'vitest';
import { installOrderTrace, recordingFault } from '../e2e/escortTrace';

/**
 * The ESCORT walk's order trace (`../e2e/escortTrace.ts`; item 7's review F1): an instrument that must leave the room as
 * it was -- each wrapped call (`text`, `dropped`, `extraction.order`) made with EVERY argument it was given and its result
 * returned unchanged. The review found `dropped` cut to three of its five arguments (`Room.dropped(kind, why, p?,
 * logOnly = false, seq?)`): log-only refusals counted as refusals, a refused round's seq lost from the shot ledger.
 */
function fakeRoom() {
  const calls: Record<string, unknown[][]> = { text: [], dropped: [], order: [] };
  const room = {
    tick: 7,
    text(...a: unknown[]) { calls.text!.push(a); return 'text-result'; },
    dropped(...a: unknown[]) { calls.dropped!.push(a); return 'dropped-result'; },
    extraction: { order(...a: unknown[]) { calls.order!.push(a); return 'order-result'; } },
  };
  return { room, calls };
}

describe('the ESCORT walk order trace passes every argument and result through', () => {
  it('dropped: all five arguments (kind, why, player, logOnly, seq) and its result', () => {
    const { room, calls } = fakeRoom();
    installOrderTrace(room);
    const p = { id: 2 };
    expect(room.dropped('fire', 'stale', p, true, 1234)).toBe('dropped-result');
    expect(calls.dropped!.at(-1)).toEqual(['fire', 'stale', p, true, 1234]);
  });

  it('text and extraction.order: every argument and the result, the trace recorded beside them', () => {
    const { room, calls } = fakeRoom();
    const t = installOrderTrace(room);
    const ev = { type: 'hostageOrder', seq: 3, hostage: 240, cmd: 4, eye: [0, 0, 0], dir: [0, 0, 1] };
    expect(room.text(2, ev, 'extra')).toBe('text-result');
    expect(calls.text!.at(-1)).toEqual([2, ev, 'extra']);
    expect(room.extraction.order(2, ev, 'extra')).toBe('order-result');
    expect(calls.order!.at(-1)).toEqual([2, ev, 'extra']);
    expect(t.sent).toHaveLength(1);
    expect(t.judged).toHaveLength(1);
  });

  it('installed once: a second install returns the same trace and wraps nothing twice', () => {
    const { room, calls } = fakeRoom();
    const a = installOrderTrace(room), b = installOrderTrace(room);
    expect(b).toBe(a);
    room.dropped('k', 'w');
    expect(calls.dropped).toHaveLength(1);
    expect(a.dropped).toHaveLength(1);
  });
});

describe('the ESCORT walk refuses a fall recording that holds no evidence (escort3 finding 2)', () => {
  const frame = { t: 1, dt: 16, feet: [0, 0, 0], floor: 0, air: false };
  it('an empty recording is refused', () => {
    expect(recordingFault({ rec: [], err: null, errs: 0 })).toMatch(/no frames/);
  });
  it('a failed read (the evaluate threw) is refused', () => {
    expect(recordingFault({ rec: [], err: 'evaluate: Target closed', errs: -1 })).not.toBeNull();
  });
  it('a recorder that threw on any frame is refused, frames or not', () => {
    expect(recordingFault({ rec: [frame, frame], err: 'boom', errs: 1 })).toMatch(/threw/);
    expect(recordingFault({ rec: [frame], err: null, errs: 2 })).not.toBeNull();
  });
  it('an error-free, non-empty recording is accepted', () => {
    expect(recordingFault({ rec: [frame], err: null, errs: 0 })).toBeNull();
  });
});
