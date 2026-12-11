import { describe, expect, it } from 'vitest';
import { WorldState } from '../src/worldState';

/**
 * LATER 1784: `WorldState.resets` counts the world's resets, so a page that flew a display (the chopper) can tell a world
 * reset under it (a replay seek, `ReplayClient.seek`) from one kept (a reconnect). An instrument; no behaviour of its own.
 */
describe('LATER 1784: WorldState.resets', () => {
  it('starts at 0 and moves by one at each reset', () => {
    // A world of no nodes: `reset` walks empty maps (its saved nodes, owners, runs) and bumps the grid's revision.
    const w = new WorldState({ initial: [], autostart: [] } as never, { owners: [] } as never, { revision: 0 } as never);
    expect(w.resets).toBe(0);
    w.reset(); w.reset();
    expect(w.resets).toBe(2);
  });
});
