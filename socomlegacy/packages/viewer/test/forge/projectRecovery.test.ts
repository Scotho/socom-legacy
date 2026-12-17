import { describe, expect, it } from 'vitest';
import { discarded, geometryRefsOf, keepBrowserCopies, recentOffer, recentOrder, RECENT_PROJECTS_MAX, type RecentProject } from '../../src/forge/projectRecovery';

/**
 * The browser's copy of each project (the owner, 2026-11-27: the autosave and the browser's saves merged into projects; a
 * browser adaptation, no original): the recent list's order and length, and what the empty start offers for an entry.
 */
describe('recent projects', () => {
  it('keeps the newest, at most the list\'s length, and never lets go of one with unsaved work', () => {
    const list = Array.from({ length: RECENT_PROJECTS_MAX + 3 }, (_, i) => ({ id: `p${String(i).padStart(2, '0')}`, editedAt: i, unsaved: false }));
    list[0]!.unsaved = true;                                     // the oldest, but holding unsaved work
    const { keep, drop } = recentOrder(list);
    expect(keep[0]).toBe(`p${RECENT_PROJECTS_MAX + 2}`);         // newest first
    expect(keep).toContain('p00');
    expect(drop).toEqual(['p02', 'p01']);
    expect(keep.length + drop.length).toBe(list.length);
  });

  it('offers Restore for unsaved work, else the file where the browser kept it, else the browser\'s copy', () => {
    const handle = { kind: 'file' as const, name: 'x.forgeproj', getFile: async () => new File([], 'x'), createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
    expect(recentOffer({ unsaved: true, handle })).toBe('restore');
    expect(recentOffer({ unsaved: false, handle })).toBe('file');
    expect(recentOffer({ unsaved: false, handle: null })).toBe('copy');
  });

  it('Discard goes back to what the file last held, and lets go of a project never saved', () => {
    const p: RecentProject = { id: 'p', name: 'Yard', editedAt: 2, savedAt: 1, unsaved: true, bytes: new Uint8Array([2]), savedBytes: new Uint8Array([1]), handle: null };
    expect(discarded(p)).toEqual({ ...p, bytes: new Uint8Array([1]), unsaved: false });
    expect(discarded({ ...p, savedAt: null, savedBytes: null })).toBeNull();
  });

  it("keeps a disc map's geometry edits by reference -- the file never holds them -- and Discard takes its save's back", () => {
    const g = (c: string): string => `geometry:${c.repeat(64)}`;
    const p: RecentProject = { id: 'p', name: 'Yard', editedAt: 2, savedAt: 1, unsaved: true, bytes: new Uint8Array([2]), savedBytes: new Uint8Array([1]), handle: null, geometry: g('b'), savedGeometry: g('a') };
    expect(discarded(p)).toMatchObject({ geometry: g('a'), savedGeometry: g('a'), unsaved: false });
    // The startup sweep keeps every geometry a project names: its own and its save's.
    expect(geometryRefsOf([p, { ...p, id: 'q', geometry: null, savedGeometry: undefined }]).sort()).toEqual([g('a'), g('b')]);
  });
});

describe("the browser's copies kept", () => {
  it('asks the browser once to keep them through a clean-up, and says whether it will', async () => {
    let asked = 0;
    const storage = { persisted: async () => false, persist: async () => { asked++; return true; } };
    expect(await keepBrowserCopies(storage)).toBe(true);
    expect(asked).toBe(1);
    expect(await keepBrowserCopies({ persisted: async () => true, persist: async () => { asked++; return true; } })).toBe(true);
    expect(asked).toBe(1);                                         // kept already: not asked again
    expect(await keepBrowserCopies({ persisted: async () => false, persist: async () => false })).toBe(false);
    expect(await keepBrowserCopies(undefined)).toBeNull();          // a browser that cannot say
  });
});
