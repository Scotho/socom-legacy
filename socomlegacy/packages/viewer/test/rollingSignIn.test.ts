import { describe, expect, it } from 'vitest';
import { fetchAccountService, RENEW_EVERY_MS_ADAPTATION } from '../src/connectHost';

/**
 * ROLLING-SIGN-IN (OT.R288; product track, a browser adaptation), the page's half: an open page renews its sign-in once an
 * hour on the keep-alive's beat, with the ticket and this browser's cookies; a renewal never ends the session. No server
 * is contacted; names invented.
 */
const BASE = 'https://game.test', BEAT = 30_000;

function page(answer: (path: string) => number | 'lost' = () => 204) {
  const clock = { now: 1_000_000 };
  const calls: { path: string; credentials: unknown; body: unknown; at: number }[] = [];
  const fetchFn = ((url: string, init: RequestInit) => {
    const path = url.slice(BASE.length), a = answer(path);
    calls.push({ path, credentials: init.credentials, body: JSON.parse(init.body as string) as unknown, at: clock.now });
    return a === 'lost' ? Promise.reject(new TypeError('offline')) : Promise.resolve(new Response(null, { status: a }));
  }) as typeof fetch;
  const service = fetchAccountService(BASE, fetchFn, undefined, undefined, { now: () => clock.now });
  const beats = async (ms: number, ticket = 't1'): Promise<boolean[]> => {
    const alive: boolean[] = [];
    for (let t = 0; t < ms; t += BEAT) { clock.now += BEAT; alive.push(await service.keepAlive!(ticket)); await Promise.resolve(); }
    return alive;
  };
  return { clock, calls, beats, renewals: () => calls.filter((c) => c.path === '/account/renew') };
}

describe('ROLLING-SIGN-IN: an open page renews its sign-in', () => {
  it('once an hour, with the ticket and the cookies; the keep-alive itself sends none', async () => {
    const p = page();
    await p.beats(3 * RENEW_EVERY_MS_ADAPTATION + BEAT);
    expect(p.renewals().map((c) => [c.credentials, c.body])).toEqual(Array.from({ length: 3 }, () => ['include', { ticket: 't1' }]));
    expect(p.renewals()[1]!.at - p.renewals()[0]!.at).toBe(RENEW_EVERY_MS_ADAPTATION);
    expect(new Set(p.calls.filter((c) => c.path !== '/account/renew').map((c) => c.credentials))).toEqual(new Set(['omit']));
  });

  it('after a night asleep, at the first beat', async () => {
    const p = page();
    await p.beats(BEAT);
    p.clock.now += 9 * RENEW_EVERY_MS_ADAPTATION;
    await p.beats(BEAT);
    expect(p.renewals()).toHaveLength(1);
  });

  it('refused, it ends nothing and is asked again an hour later; unanswered or a server fault, at the next beat', async () => {
    for (const [answer, asked] of [[403, 1], [429, 1], [503, 3], ['lost', 3]] as const) {
      const p = page((path) => (path === '/account/renew' ? answer : 204));
      await p.beats(RENEW_EVERY_MS_ADAPTATION);
      const alive = await p.beats(3 * BEAT);
      expect([answer, alive, p.renewals().length]).toEqual([answer, [true, true, true], asked]);
    }
  });

  it('a new ticket starts its own hour', async () => {
    const p = page();
    await p.beats(RENEW_EVERY_MS_ADAPTATION / 2);
    await p.beats(RENEW_EVERY_MS_ADAPTATION / 2, 't2');
    expect(p.renewals()).toEqual([]);
  });
});
