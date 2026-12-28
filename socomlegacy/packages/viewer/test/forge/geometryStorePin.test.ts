import { IDBFactory as FakeFactory, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * LATER 3152 N3 (the main controller's decision, 2026-12-22; product track, a browser adaptation): the safety net under
 * the reader. A stored geometry the page could not read is PINNED (`../../src/forge/geometryStore` `pinGeometry`): the
 * sweep never deletes a pinned asset, whatever names it or does not and however old it is. So a geometry that would not
 * open -- for whatever reason, a fault of the reader's included -- is still in the browser to be opened by a later build.
 *
 * Reader 3's third reread, P1: the pin is a ROW OF ITS OWN that holds only the asset's name (`pin:` and the name), never
 * the asset written again -- that was up to 16 MB rewritten, which a full store refuses, and the pin was then lost
 * unsaid. `pinGeometry` answers true once the pin is kept, false when this browser has not the asset, and REJECTS when the
 * store refuses, so the page can say so.
 */
type Row = { id: string; bytes?: ArrayBuffer; at: number };
const withStore = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, done: (v: T) => void) => void): Promise<T> => new Promise((resolve, reject) => {
  const open = indexedDB.open('s2u-forge-geometry');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const tx = db.transaction('geometry', mode);
    let out: T;
    run(tx.objectStore('geometry'), (v) => { out = v; });
    tx.oncomplete = () => { db.close(); resolve(out); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  };
});
const rows = (): Promise<Row[]> => withStore<Row[]>('readonly', (s, done) => { const all = s.getAll(); all.onsuccess = () => done(all.result as Row[]); });
/** Every row made old: past the sweep's grace. */
const age = (): Promise<void> => withStore<void>('readwrite', (s, done) => { const all = s.getAll(); all.onsuccess = () => { for (const r of all.result as Row[]) s.put({ ...r, at: 1 }); done(); }; });

describe('LATER 3152 N3, P1: a pinned geometry is never swept, and its pin is a row of its own', () => {
  beforeEach(() => { vi.resetModules(); vi.stubGlobal('indexedDB', new FakeFactory()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('the sweep drops an old asset nothing names, and leaves a pinned one and its pin', async () => {
    const store = await import('../../src/forge/geometryStore');
    const a = await store.putGeometry(new Uint8Array([1, 2, 3])), b = await store.putGeometry(new Uint8Array([4, 5, 6]));
    await age();
    expect(await store.pinGeometry(a)).toBe(true);
    // The pin holds the name alone, and the asset was not written again (its time is as it was).
    const kept = await rows();
    const pin = kept.find((r) => r.id === `pin:${a}`)!;
    expect(pin).toBeDefined();
    expect(Object.keys(pin).sort()).toEqual(['at', 'id']);
    expect(kept.find((r) => r.id === a)!.at).toBe(1);
    expect(kept.find((r) => r.id === a)!.bytes!.byteLength).toBe(3);
    await age();
    expect(await store.sweepGeometry([], Date.now())).toBe(1);
    expect(Array.from((await store.getGeometry(a))!)).toEqual([1, 2, 3]);
    expect(await store.getGeometry(b)).toBeNull();
    expect((await rows()).map((r) => r.id).sort()).toEqual([a, `pin:${a}`].sort());
    // Swept again and again, it stays; pinned twice, it is one pin.
    expect(await store.pinGeometry(a)).toBe(true);
    await age();
    expect(await store.sweepGeometry([], Date.now())).toBe(0);
    expect(await store.getGeometry(a)).not.toBeNull();
    expect(await rows()).toHaveLength(2);
  });

  it('the same bytes written again over a pinned asset stay pinned; an asset this browser has not got is not pinned', async () => {
    const store = await import('../../src/forge/geometryStore');
    const a = await store.putGeometry(new Uint8Array([9, 9]));
    await store.pinGeometry(a);
    expect(await store.putGeometry(new Uint8Array([9, 9]))).toBe(a);
    await age();
    expect(await store.sweepGeometry([], Date.now())).toBe(0);
    expect(Array.from((await store.getGeometry(a))!)).toEqual([9, 9]);
    expect(await store.pinGeometry(`geometry:${'0'.repeat(64)}`)).toBe(false);
    expect((await rows()).map((r) => r.id).sort()).toEqual([a, `pin:${a}`].sort());
    // A pin is no asset: nothing reads it as one.
    expect(await store.getGeometry(`pin:${a}`)).toBeNull();
  });

  it('a store that refuses the pin makes pinGeometry reject, so the page can say the geometry is not marked', async () => {
    const store = await import('../../src/forge/geometryStore');
    const a = await store.putGeometry(new Uint8Array([7]));
    const put = vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); });
    await expect(store.pinGeometry(a)).rejects.toThrow(/quota/i);
    put.mockRestore();
    expect((await rows()).map((r) => r.id)).toEqual([a]);
  });
});
