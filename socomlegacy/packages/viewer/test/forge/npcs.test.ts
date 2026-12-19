import { describe, expect, it } from 'vitest';
import { PLAYER_SEAT, soloSideOption } from '../../src/forge/npcs';

/** Play settings: the side chosen seats the player there; Auto leaves the room its own seat (SEAL). The NPC object is retired. */
describe('Play settings: the side chosen seats the player there', () => {
  it('a side named reaches the room; none, the room keeps its own seat', () => {
    expect(soloSideOption('terrorist').soloSide?.(PLAYER_SEAT)).toBe('terrorist');
    expect(soloSideOption('terrorist').soloSide?.(PLAYER_SEAT + 1)).toBeUndefined();
    expect(soloSideOption()).toEqual({});
  });
});
