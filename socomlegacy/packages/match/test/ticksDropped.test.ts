import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssetSource } from '@s2u/archive';
import { MatchServer } from '../src/server';
import { TICK_HZ } from '../../viewer/src/sim';

/**
 * LATER 163 (product track: an operator's and a test's instrument, no original; the game's behaviour is unchanged). The
 * server's clock (`MatchServer.loop`) runs at most five steps a wake and drops a longer stall's backlog -- the clock
 * re-phased to the wake, the steps never run (`server.ts`, "a long stall is dropped, not replayed"). `/metrics` counts
 * those steps, `s2u_ticks_dropped_total` beside `s2u_ticks_total`: whole steps, the fraction of a step each re-phase
 * leaves carried to the next, so `ticks + dropped` is the clock's whole steps since its start, whatever the host's load.
 * Never reset by `resetRates`, as the ticks are not. The stepping itself is pinned here too: five steps in a stalled
 * wake, the backlog within five caught up, the clock re-phased past it.
 *
 * The clock is driven by hand: `performance.now` read off `t` (in periods of 1000 / `TICK_HZ` ms), the timer the loop
 * sets fired by vitest's fake timers -- one wake per `wake(t)`, however late.
 */

const source: AssetSource = { list: async () => [], read: async () => { throw new Error('no disc here'); } };
const P = 1000 / TICK_HZ;

const value = (text: string, series: string): number => {
  const line = text.split('\n').find((l) => l.startsWith(`${series} `));
  return line === undefined ? NaN : Number(line.slice(series.length + 1));
};

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('LATER 163: the steps a stall drops are counted (s2u_ticks_dropped_total)', () => {
  it('counts a stalled wake\'s backlog past five steps, carries the fraction, keeps it over resetRates; the stepping is as before', () => {
    let t = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(performance, 'now').mockImplementation(() => t * P);
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined });
    const wake = (at: number): void => { t = at; vi.runOnlyPendingTimers(); };
    const read = (): [number, number] => { const m = server.metrics(); return [value(m, 's2u_ticks_total'), value(m, 's2u_ticks_dropped_total')]; };
    (server as unknown as { loop(): void }).loop();               // the clock's slot 0 at t = 0
    for (let k = 0; k < 10; k++) wake(k + 0.1);                   // ten wakes on time: one step each, slots 0..9
    expect(read()).toEqual([10, 0]);
    // A stall of 30.5 periods: the wake runs five steps (slots 10..14), then drops the rest, 39.6 - 15 = 24.6 steps --
    // 24 counted, 0.6 carried -- and the clock re-phases to the wake (its next slot at 39.6).
    wake(39.6);
    expect(read()).toEqual([15, 24]);
    wake(40);                                                     // the re-phased slot 39.6: one step
    expect(read()).toEqual([16, 24]);
    // A second such stall: five steps (40.6..44.6), then 70.2 - 45.6 = 24.6 dropped -- 24.6 + 0.6 = 49.2 in all, 49 counted.
    wake(70.2);
    expect(read()).toEqual([21, 49]);
    expect(21 + 49).toBe(Math.floor(70.2));                       // the clock's whole periods, none lost uncounted
    // A backlog within five steps is caught up, not dropped: 4.5 periods late, the wake runs five (70.2..74.2).
    wake(74.7);
    expect(read()).toEqual([26, 49]);
    server.resetRates();                                          // the ticks' semantics: a total, never reset
    expect(read()).toEqual([26, 49]);
    void server.stop();
  });
});
