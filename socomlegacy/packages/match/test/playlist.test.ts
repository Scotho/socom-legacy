import { describe, expect, it } from 'vitest';
import { explicitPlaylist, nextRotation, validRotation } from '../src/playlist';

describe('explicit match playlist progression (research 192 §3.8)', () => {
  it('keeps order and duplicate entries and wraps at the terminator', () => {
    const d = new Uint8Array(256); d.set([72, 72, 2, 0, 51], 8);
    const maps = explicitPlaylist(d, 'MP72');
    expect(maps).toEqual(['MP72', 'MP72', 'MP2']);
    let r = { index: 0, serial: 0 };
    r = nextRotation(maps, r); expect(r).toEqual({ index: 1, serial: 1 });
    r = nextRotation(maps, r); expect(maps[r.index]).toBe('MP2');
    r = nextRotation(maps, r); expect(r).toEqual({ index: 0, serial: 3 });
  });
  it('repeats a single map and falls back when no explicit list was supplied', () => {
    const maps = explicitPlaylist([], 'MP72');
    expect(maps).toEqual(['MP72']);
    expect(nextRotation(maps, { index: 0, serial: 7 })).toEqual({ index: 0, serial: 8 });
  });
  it('rejects invalid cursors rather than deriving a duplicate entry from its map name', () => {
    for (const r of [null, [], { index: 0, serial: 0, extra: 'not a cursor' }, { index: -1, serial: 0 }, { index: 2, serial: 0 }, { index: 0, serial: -1 }]) expect(validRotation(r, 2)).toBe(false);
    expect(() => nextRotation(['MP72'], { index: 2, serial: 0 })).toThrow();
  });
});
