import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { READ_SET_VERSION, SOCOM2_US_BOOT } from '@s2u/archive';
import type { DiscExtractRecord, ExtractionState } from '../src/discExtract';
import { KEPT_LOOK_WAIT_MS_ADAPTATION, bootChoice, type BootParts } from '../src/discIndex';

/**
 * TESTROOM-KEPT-DISC (LATER 2469; the owner: "it should use the disc a player has already provided and not ask again"):
 * the test room opened by itself, by a link or by a reload takes the disc kept in this browser, and asks only when no
 * whole one is kept. The order of its sources stays: `?devmode`'s served tree, a disc chosen on this visit, then the kept
 * one; the replay viewer's frame takes what the viewer hands it. A check that is slow, or never answers, does not keep the
 * way in from the visitor. A browser adaptation with no original.
 */
const record: DiscExtractRecord = {
  v: 1, readSet: READ_SET_VERSION, identity: { boot: SOCOM2_US_BOOT, ver: '1.02', vmode: 'NTSC' }, backend: 'opfs', dir: 'd',
  files: [{ path: 'SYSTEM.CNF', size: 60, sha256: 'a'.repeat(64), done: true }], total: 60, persisted: true, started: 1, when: 2,
};
const parts = (o: Partial<BootParts> & { state?: ExtractionState } = {}): BootParts & { kept: ReturnType<typeof vi.fn>; slow: ReturnType<typeof vi.fn> } => {
  const { state = 'whole', ...rest } = o;
  return {
    served: false, hasServed: async () => false, pending: () => false, choosing: () => false, opened: () => false, slow: vi.fn(), ...rest,
    kept: vi.fn(o.kept ?? (async () => ({ record: state === 'none' ? null : record, state }))),
  } as BootParts & { kept: ReturnType<typeof vi.fn>; slow: ReturnType<typeof vi.fn> };
};

describe('what the test room opens on', () => {
  it('a disc kept whole: that disc, and the disc page is not offered', async () => {
    expect(await bootChoice(parts())).toEqual({ kept: record });
  });

  it('none kept, or not whole, or the storage refuses: the disc page, as before', async () => {
    for (const state of ['none', 'partial', 'evicted'] as const) expect(await bootChoice(parts({ state })), state).toBe('offer-disc');
    expect(await bootChoice(parts({ kept: async () => { throw new Error('SecurityError'); } }))).toBe('offer-disc');
  });

  it('?devmode\'s served tree first: the kept disc is not looked for; with no tree served, it is', async () => {
    const p = parts({ served: true, hasServed: async () => true });
    expect(await bootChoice(p)).toBe('served');
    expect(p.kept).not.toHaveBeenCalled();
    expect(await bootChoice(parts({ served: true }))).toEqual({ kept: record });
  });

  it('a disc chosen on this visit wins: being checked, being listed or open, before the look and during it', async () => {
    expect(await bootChoice(parts({ choosing: () => true }))).toBe('offer-disc');
    expect(await bootChoice(parts({ pending: () => true }))).toBe('offer-disc');
    expect(await bootChoice(parts({ opened: () => true }))).toBe('wait');
    for (const [name, want] of [['choosing', 'offer-disc'], ['pending', 'offer-disc'], ['opened', 'wait']] as const) {
      let now = false;
      const p = parts({ [name]: () => now, kept: async () => { now = true; return { record, state: 'whole' as const }; } });
      expect(await bootChoice(p), name).toBe(want);
    }
  });

  it('the replay viewer\'s frame never looks: what the viewer hands it is its disc', async () => {
    expect(await bootChoice({ ...parts(), kept: null })).toBe('offer-disc');
  });
});

describe('a check of the kept disc that is slow, or never answers', () => {
  afterEach(() => { vi.useRealTimers(); });
  const held = () => {
    let answer = (_: { record: DiscExtractRecord | null; state: ExtractionState }): void => {};
    const kept = new Promise<{ record: DiscExtractRecord | null; state: ExtractionState }>((r) => { answer = r; });
    return { kept: async () => kept, answer: (state: ExtractionState) => { answer({ record: state === 'none' ? null : record, state }); } };
  };

  it('the disc page is offered after a moment, not before, and a kept disc found later is still opened', async () => {
    vi.useFakeTimers();
    const h = held();
    const p = parts({ kept: h.kept });
    const start = bootChoice(p);
    await vi.advanceTimersByTimeAsync(KEPT_LOOK_WAIT_MS_ADAPTATION - 1);
    expect(p.slow).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(p.slow).toHaveBeenCalledTimes(1);
    h.answer('whole');
    expect(await start).toEqual({ kept: record });
  });

  it('a quick answer never offers it, and a disc chosen meanwhile needs no offer and wins', async () => {
    vi.useFakeTimers();
    const quick = parts();
    expect(await bootChoice(quick)).toEqual({ kept: record });
    let chosen = false;
    const h = held();
    const p = parts({ kept: h.kept, choosing: () => chosen });
    const start = bootChoice(p);
    chosen = true;
    await vi.advanceTimersByTimeAsync(KEPT_LOOK_WAIT_MS_ADAPTATION * 2);
    expect(quick.slow).not.toHaveBeenCalled();
    expect(p.slow).not.toHaveBeenCalled();
    h.answer('whole');
    expect(await start).toBe('offer-disc');
  });
});

describe('the test room\'s page (./main)', () => {
  const main = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.ts'), 'utf-8');
  it('looks with the launcher\'s own check, not in the replay viewer\'s frame, and opens what it finds as the kept disc', () => {
    expect(main).toMatch(/checkKeptDisc\(\{\}, \{ whole: /);
    expect(main).toMatch(/kept: REPLAY_WORLD \? null : lookForKept,/);
    expect(main).toMatch(/slow: \(\) => \{ ui\.offerDisc\(\); /);
    expect(main).toMatch(/openDisc\(\{ kind: 'stored', identity: \{ \.\.\.start\.kept\.identity \} \}\);/);
  });
});
