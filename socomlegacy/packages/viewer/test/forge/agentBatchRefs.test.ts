import { describe, expect, it } from 'vitest';
import { planForgeLayout } from '../../src/forge/agent/commands';
import { emptyLayout } from '../../src/forge/layout';

/**
 * The agent's batch (a browser adaptation, FG.R2): its edits name placements by their place in the layout (`spawn:0`), so
 * once one edit takes a placement out, a later edit may name none by ref -- in a `refs` list or in `placement.set`'s one
 * `ref` alike.
 */
describe('a batch that deletes a placement refuses every later ref', () => {
  const three = () => {
    let l = emptyLayout({ kind: 'blank', library: 'floor' });
    for (const x of [10, 20, 30]) l = planForgeLayout(l, 'piece.place', { asset: 'MP2:a_dumpster', at: [x, 0, 0] }, []);
    return l;
  };
  const batch = (...edits: { operation: string; args: Record<string, unknown> }[]) => () => planForgeLayout(three(), 'layout.batch', { edits }, []);
  const remove = { operation: 'piece.delete', args: { refs: ['piece:0'] } };
  const tilt = { operation: 'placement.set', args: { ref: 'piece:1', field: 'roll', value: 0.5 } };

  it('one `ref` after a delete', () => { expect(batch(remove, tilt)).toThrow('A batch cannot reuse revision refs'); });
  it('a `refs` list after a delete, as before', () => { expect(batch(remove, remove)).toThrow('A batch cannot reuse revision refs'); });
  it('a `ref` before the delete is taken', () => { expect(batch(tilt, remove)().pieces).toHaveLength(2); });
});
