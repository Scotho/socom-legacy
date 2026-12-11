import { describe, expect, it } from 'vitest';
import { TICK_HZ, type ServerEvent } from '../src/net/protocol';
import { emptyFold, EVENT_CLASS, foldedJoin, foldEvent } from '../src/replay/fold';

/**
 * LATER 1784 (REPLAY-CHOPPER-SEEK; the chopper review's F3): a replay seeked past SEALcheck's chopper call shows the
 * chopper -- the fold keeps the call (`chopper`, stateful) and the folded join's welcome carries it as the room's welcome
 * carries it to a late joiner (`welcome.chopper`: the animation and the call's tick), so the replay page flies it from the
 * call's time (`NetPage`'s owed chopper; `CHOPPER_JOIN_STEP_ADAPTATION`). A round's start drops it, as the room's reset
 * does. A browser adaptation (the replay), product track.
 */
describe('LATER 1784: a replay seek past the chopper call', () => {
  it("the chopper event is stateful: a seek folds it", () => {
    expect(EVENT_CLASS.chopper).toBe('stateful');
  });

  it("the folded welcome carries the call's animation and tick; none before the call", () => {
    const s = emptyFold();
    foldEvent(s, { type: 'roundStart', round: 1, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 0, startTick: 100 } as ServerEvent, 100, TICK_HZ);
    expect(foldedJoin(s, 4000, TICK_HZ, []).welcome.chopper).toBeUndefined();
    foldEvent(s, { type: 'chopper', anim: 'chopper_rescue2', at: 5100 } as ServerEvent, 5100, TICK_HZ);
    expect(foldedJoin(s, 6000, TICK_HZ, []).welcome.chopper).toEqual({ anim: 'chopper_rescue2', at: 5100 });
  });

  it("a round's start drops it", () => {
    const s = emptyFold();
    foldEvent(s, { type: 'chopper', anim: 'chopper_rescue1', at: 5100 } as ServerEvent, 5100, TICK_HZ);
    foldEvent(s, { type: 'roundStart', round: 2, seconds: 360, wins: { seal: 1, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 9000 } as ServerEvent, 9000, TICK_HZ);
    expect(foldedJoin(s, 9500, TICK_HZ, []).welcome.chopper).toBeUndefined();
  });
});
