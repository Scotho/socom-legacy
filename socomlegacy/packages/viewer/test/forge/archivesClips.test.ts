// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Row 1 of the Forge review of 2026-12-22 (product track; a browser adaptation, the Forge's own archive cache -- no
 * game value: which of the disc's clips are LOADED, never what they hold). `Archives.clips(names)` kept one answer and
 * ignored `names` on every later call, so the first caller decided for the whole visit: an NPC marker asks only for the
 * walking clips, Test Walk for those and the weapon clips, Play and a lobby match for the full list. Open or place an
 * NPC and then press Play, and the match had no throw, death, flinch, climb, door, binocular or turret clips. The decode
 * thread is a stand-in here: its messages are read and answered by hand (as `./archivesSettle.test.ts`).
 */
class FakeWorker extends EventTarget {
  static last: FakeWorker | null = null;
  readonly posted: { kind: string; id: number; clips?: string[] }[] = [];
  constructor(..._args: unknown[]) { super(); FakeWorker.last = this; }
  postMessage(m: { kind: string; id: number; clips?: string[] }): void { this.posted.push(m); }
  terminate(): void {}
  send(data: unknown): void { this.dispatchEvent(new MessageEvent('message', { data })); }
}

describe('row 1: each list of clips is asked for, not only the first', () => {
  beforeEach(() => { vi.stubGlobal('Worker', FakeWorker); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const plays = (w: FakeWorker) => w.posted.filter((m) => m.kind === 'play');

  it('a second, longer list sends a second request and gets its own answer', async () => {
    const { Archives } = await import('../../src/forge/archives');
    const a = new Archives({ kind: 'served' } as never);
    const w = FakeWorker.last!;
    const walk = a.clips(['walk', 'run']);
    const all = a.clips(['walk', 'run', 'throw', 'death']);
    expect(plays(w).map((m) => m.clips)).toEqual([['walk', 'run'], ['walk', 'run', 'throw', 'death']]);
    w.send({ kind: 'play', id: plays(w)[0]!.id, data: { which: 'the walking clips' } });
    w.send({ kind: 'play', id: plays(w)[1]!.id, data: { which: 'the full list' } });
    expect(await walk).toEqual({ which: 'the walking clips' });
    expect(await all).toEqual({ which: 'the full list' });   // on the old code: the walking clips again
  });

  it('the same list again, in any order and with a name twice, sends nothing more and shares the answer', async () => {
    const { Archives } = await import('../../src/forge/archives');
    const a = new Archives({ kind: 'served' } as never);
    const w = FakeWorker.last!;
    const first = a.clips(['walk', 'run']);
    const again = a.clips(['run', 'walk', 'run']);
    expect(plays(w)).toHaveLength(1);
    expect(again).toBe(first);
    w.send({ kind: 'play', id: plays(w)[0]!.id, data: { which: 'once' } });
    expect(await again).toEqual({ which: 'once' });
  });

  it('another source (a disc opened) asks afresh', async () => {
    const { Archives } = await import('../../src/forge/archives');
    const a = new Archives({ kind: 'served' } as never);
    const w = FakeWorker.last!;
    void a.clips(['walk']);
    a.setSource({ kind: 'served' } as never);
    void a.clips(['walk']);
    expect(plays(w)).toHaveLength(2);
  });
});
