import { describe, expect, it } from 'vitest';
import { layoutOfAuthoring, readForgeAuthoring, retiredNpcsOf } from '../../src/forge/rulesAuthoring';

/**
 * An older save with placed NPCs opens with them dropped, and says so (the Forge's owner (crispy, OT.R112), 2026-12-17: old saves "Drop
 * them, say so"): the read counts them, from a file's text or a save kept in the browser as its record was.
 */
const M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const v1 = { forge: 1, base: { kind: 'map', archive: 'MP2' }, pieces: [{ asset: 'MP2:crate', m: M }], spawns: [{ team: 'A', p: [1, 0, 2], yaw: 0 }],
  npcs: [{ side: 'terrorist', type: 1, p: [5, 0, 6], yaw: 0 }, { side: 'seal', type: 0, p: [7, 0, 8], yaw: 0 }] };

describe('opening a save with the retired NPC object', () => {
  it('counts the NPCs a file held, and opens without them', () => {
    const read = readForgeAuthoring(JSON.stringify(v1), 'Yard');
    expect(retiredNpcsOf(read)).toBe(2);
    expect('npcs' in layoutOfAuthoring(read)).toBe(false);
  });
  it('counts a browser save\'s raw NPC rows', () => {
    const fresh = readForgeAuthoring(JSON.stringify({ ...v1, npcs: undefined }), 'Yard');
    expect(retiredNpcsOf(fresh)).toBe(0);
    const kept = { record: { ...fresh.record, npcs: [['terrorist', 1, 5, 0, 6, 0]] } };
    expect(retiredNpcsOf(kept as typeof fresh)).toBe(1);
    expect('npcs' in layoutOfAuthoring(kept as typeof fresh)).toBe(false);
  });
});
