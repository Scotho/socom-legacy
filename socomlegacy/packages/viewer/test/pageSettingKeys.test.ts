/**
 * LATER 1795 (a browser adaptation): `pageSettingKeys`, the one listing of this browser's keys -- the settings export finds
 * every pad profile by it (`s2u.startup.v1.pad.<id JSON>`, one per pad ever bound, plugged in or not). Through the page's
 * guarded boundary: a storage that is absent or throws lists nothing, never throws.
 */
import { describe, expect, it } from 'vitest';
import { pageSettingKeys } from '../src/pageStore';

const storage = (keys: string[]) => ({ get length() { return keys.length; }, key: (i: number) => keys[i] ?? null });

describe('LATER 1795: pageSettingKeys', () => {
  it('lists every key the storage holds', () => {
    expect(pageSettingKeys(() => storage(['a', 's2u.startup.v1.pad.["x"]']))).toEqual(['a', 's2u.startup.v1.pad.["x"]']);
  });
  it('lists nothing where there is no storage', () => {
    expect(pageSettingKeys(() => null)).toEqual([]);
    expect(pageSettingKeys(() => undefined)).toEqual([]);
  });
  it('lists nothing where reaching the storage throws, or reading it does', () => {
    expect(pageSettingKeys(() => { throw new DOMException('denied', 'SecurityError'); })).toEqual([]);
    expect(pageSettingKeys(() => ({ get length(): number { throw new Error('gone'); }, key: () => null }))).toEqual([]);
  });
});
