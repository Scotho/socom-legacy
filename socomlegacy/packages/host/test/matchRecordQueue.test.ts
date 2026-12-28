import { describe, expect, it } from 'vitest';
import * as queueModule from '../src/matchRecordQueue';
import { MATCH_RECORD_QUEUE_BYTES_MAX_ADAPTATION, MATCH_RECORD_QUEUE_PARTS_MAX_ADAPTATION, MATCH_RECORD_RESEND_MS_ADAPTATION, MatchRecordQueue } from '../src/matchRecordQueue';

/**
 * HS-234 (the match stats plan, MS.R7 amended by OT.R268; product track, an adaptation): the queue's own accounting -- the
 * bytes it says it holds after each way a part comes or goes, and the bound on the parts just sent. `link.test.ts` holds
 * what the link does with it.
 */
describe('HS-234: the match record queue\'s byte count', () => {
  const make = () => {
    const clock = { t: 1_000_000 };
    const lines: Record<string, unknown>[] = [];
    return { clock, lines, queue: new MatchRecordQueue(() => clock.t, (l) => lines.push(l)) };
  };
  const drain = (q: MatchRecordQueue): string[] => { const out: string[] = []; while (q.size > 0) out.push(...q.slice()); return out; };

  it('rises at a push (in UTF-8 bytes), falls at a slice, rises again with what a drop puts back', () => {
    const { clock, queue } = make();
    queue.push('open', 'x'.repeat(100));
    queue.push('round', 'x'.repeat(200));
    queue.push('close', '\u00e9'.repeat(25));                                 // 25 characters, 50 bytes
    expect(queue.told).toEqual({ count: 3, bytes: 350, dropped: 0 });
    expect(queue.slice()).toHaveLength(3);
    expect(queue.told).toEqual({ count: 0, bytes: 0, dropped: 0 });
    queue.push('round', 'x'.repeat(7));
    queue.closed(true);
    expect(queue.told).toEqual({ count: 4, bytes: 357, dropped: 0 });
    drain(queue);
    clock.t += MATCH_RECORD_RESEND_MS_ADAPTATION + 1;
    queue.closed(true);                                                       // too old to go again
    expect(queue.told).toEqual({ count: 0, bytes: 0, dropped: 0 });
  });

  it('a slice that leaves some behind lowers it by what left alone', () => {
    const { queue } = make();
    for (let n = 0; n < 20; n++) queue.push('round', 'x'.repeat(10));
    queue.slice();
    expect(queue.told).toEqual({ count: 4, bytes: 40, dropped: 0 });
    queue.closed(true);
    expect(queue.told).toEqual({ count: 20, bytes: 200, dropped: 0 });
  });

  it('falls by a dropped part', () => {
    const { queue } = make();
    queue.push('round', 'x'.repeat(1_000));
    for (let n = 0; n < MATCH_RECORD_QUEUE_PARTS_MAX_ADAPTATION; n++) queue.push('close', 'x'.repeat(10));
    expect(queue.told).toEqual({ count: MATCH_RECORD_QUEUE_PARTS_MAX_ADAPTATION, bytes: 10 * MATCH_RECORD_QUEUE_PARTS_MAX_ADAPTATION, dropped: 1 });
  });

  it('filled near its bytes, drained and filled again, three times over: nothing dropped, no warning', () => {
    const { clock, lines, queue } = make();
    const text = 'x'.repeat(250_000), fit = Math.floor(MATCH_RECORD_QUEUE_BYTES_MAX_ADAPTATION / text.length);
    for (let outage = 0; outage < 3; outage++) {
      for (let n = 0; n < fit; n++) queue.push('round', text);
      expect(queue.told).toEqual({ count: fit, bytes: fit * text.length, dropped: 0 });
      expect(drain(queue)).toHaveLength(fit);
      clock.t += MATCH_RECORD_RESEND_MS_ADAPTATION + 1;
      queue.closed(true);
    }
    expect(lines).toEqual([]);
  });

  it('the parts just sent are bounded in bytes, the newest kept', () => {
    expect((queueModule as Record<string, unknown>)['MATCH_RECORD_RESEND_BYTES_MAX_ADAPTATION']).toBe(8 * 1_048_576);
    const { queue } = make();
    const text = (n: number): string => String(n).padEnd(250_000, 'x');
    for (let n = 0; n < 40; n++) queue.handed('round', text(n));
    queue.closed(true);
    const fit = Math.floor((8 * 1_048_576) / 250_000);                       // 33 of the 40
    expect(queue.told).toEqual({ count: fit, bytes: fit * 250_000, dropped: 0 });
    expect(drain(queue).map((t) => parseInt(t, 10))).toEqual(Array.from({ length: fit }, (_, i) => 40 - fit + i));
    queue.closed(true);                                                       // the slices' own parts, bounded the same way
    expect(queue.told).toEqual({ count: fit, bytes: fit * 250_000, dropped: 0 });
  });
});
