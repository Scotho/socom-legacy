import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { sha256Hex, type ForgeAssetSource } from '@s2u/creator-contracts';
import {
  importSourceStore, pickerAcceptOf, readReimportFile, rememberImportFiles, type ImportFileHandle, type ImportSourceStore,
} from '../../src/forge/importSource';

/**
 * Re-import from the file an asset came from (a browser adaptation, no original). The Forge's owner (crispy, OT.R112),
 * 2026-12-19: imported assets are kept only as `.forgeasset`s ("The user already has them in their own folders"), and
 * "re-importing should still work". The page remembers each imported file's handle by its SHA-256 (the `.forgeasset`'s
 * `source.sha256`), and a re-import reads that file again -- or, when it is gone or not allowed, asks for one. No disc read.
 */

const bytes = (n: number): Uint8Array => Uint8Array.from({ length: 16 }, (_, i) => (i + n) & 0xff);
const fileOf = (name: string, b: Uint8Array): File => new File([b as BlobPart], name);
const sourceOf = async (name: string, b: Uint8Array): Promise<ForgeAssetSource> => ({ file: name, size: b.length, sha256: await sha256Hex(b) });

/** A stand-in for a browser file handle: its file now, the permission it answers, and whether its file is still there. */
const handle = (name: string, now: () => Uint8Array | null, permission: PermissionState = 'granted', grant: PermissionState = permission): ImportFileHandle & { asked: number } => {
  const h = {
    kind: 'file' as const, name, asked: 0,
    async getFile(): Promise<File> { const b = now(); if (!b) throw new DOMException('gone', 'NotFoundError'); return fileOf(name, b); },
    async queryPermission(): Promise<PermissionState> { return permission; },
    async requestPermission(): Promise<PermissionState> { h.asked++; return grant; },
  };
  return h;
};
/** A store in memory (the page's is IndexedDB, `importSourceStore`). */
const memoryStore = (): ImportSourceStore & { all: Map<string, ImportFileHandle> } => {
  const all = new Map<string, ImportFileHandle>();
  return { all, get: async (sha) => all.get(sha) ?? null, put: async (sha, h) => { all.set(sha, h); } };
};

describe('remembering an imported file', () => {
  it('keeps each handle by its file\'s SHA-256, in IndexedDB, and gives it back', async () => {
    const store = importSourceStore(new IDBFactory());
    const b = bytes(1);
    // A browser's handle is stored as it is (structured clone); a stand-in with methods could not be, so a plain one.
    const h = { kind: 'file', name: 'crate.glb' } as unknown as ImportFileHandle;
    await rememberImportFiles(store, [{ bytes: b, handle: h }]);
    const back = await store.get(await sha256Hex(b));
    expect(back?.name).toBe('crate.glb');
    expect(await store.get('0'.repeat(64))).toBeNull();
  });

  it('remembers nothing for a file with no handle (a browser without file handles)', async () => {
    const store = memoryStore();
    await rememberImportFiles(store, [{ bytes: bytes(2), handle: null }]);
    expect(store.all.size).toBe(0);
  });
});

describe('the file picker\'s types', () => {
  it('groups a chooser\'s extensions under their types, leaving bare types out', () => {
    expect(pickerAcceptOf('.glb,model/gltf-binary')).toEqual({ 'model/gltf-binary': ['.glb'] });
    expect(pickerAcceptOf('.png,.jpg,.jpeg,image/png')).toEqual({ 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'] });
    expect(pickerAcceptOf('.wav,.xyz')).toEqual({ 'audio/wav': ['.wav'], 'application/octet-stream': ['.xyz'] });
  });
});

describe('reading the file to re-import', () => {
  it('reads the remembered file again, unchanged, without asking for one', async () => {
    const store = memoryStore();
    const b = bytes(3);
    await rememberImportFiles(store, [{ bytes: b, handle: handle('crate.glb', () => b) }]);
    let picked = 0;
    const got = await readReimportFile({ source: await sourceOf('crate.glb', b), store, pick: async () => { picked++; return null; } });
    expect(got).not.toBeNull();
    expect([...got!.bytes]).toEqual([...b]);
    expect(got!.from).toBe('remembered');
    expect(got!.changed).toBe(false);
    expect(picked).toBe(0);
  });

  it('reads the remembered file as it is now, a change named, and remembers it by its new digest', async () => {
    const store = memoryStore();
    const first = bytes(4), edited = bytes(5);
    let now = first;
    const h = handle('crate.glb', () => now);
    await rememberImportFiles(store, [{ bytes: first, handle: h }]);
    now = edited;
    const got = await readReimportFile({ source: await sourceOf('crate.glb', first), store, pick: async () => null });
    expect([...got!.bytes]).toEqual([...edited]);
    expect(got!.changed).toBe(true);
    expect(await store.get(await sha256Hex(edited))).toBe(h);
  });

  it('asks for read permission when the browser has not kept it, and reads the file once given', async () => {
    const store = memoryStore();
    const b = bytes(6);
    const h = handle('crate.glb', () => b, 'prompt', 'granted');
    await rememberImportFiles(store, [{ bytes: b, handle: h }]);
    const got = await readReimportFile({ source: await sourceOf('crate.glb', b), store, pick: async () => null });
    expect(h.asked).toBe(1);
    expect(got!.from).toBe('remembered');
  });

  it('asks for a file when the remembered one is gone, or not allowed, and says which', async () => {
    for (const [h, why] of [[handle('crate.glb', () => null), 'missing'], [handle('crate.glb', () => bytes(7), 'prompt', 'denied'), 'denied']] as const) {
      const store = memoryStore();
      const b = bytes(7);
      await rememberImportFiles(store, [{ bytes: b, handle: h }]);
      const chosen = bytes(8);
      const pickedHandle = handle('crate_v2.glb', () => chosen);
      const got = await readReimportFile({ source: await sourceOf('crate.glb', b), store, pick: async () => ({ file: fileOf('crate_v2.glb', chosen), handle: pickedHandle }) });
      expect(got!.from).toBe('picked');
      expect(got!.missed).toBe(why);
      expect(got!.file.name).toBe('crate_v2.glb');
      expect(got!.changed).toBe(true);
      expect(await store.get(await sha256Hex(chosen))).toBe(pickedHandle);
    }
  });

  it('asks for a file when none was remembered (an asset imported before, or in another browser)', async () => {
    const store = memoryStore();
    const b = bytes(9);
    const got = await readReimportFile({ source: await sourceOf('crate.glb', b), store, pick: async () => ({ file: fileOf('crate.glb', b), handle: null }) });
    expect(got!.from).toBe('picked');
    expect(got!.missed).toBe('unknown');
    expect(got!.changed).toBe(false);
  });

  it('gives nothing when no file is chosen', async () => {
    const got = await readReimportFile({ source: null, store: memoryStore(), pick: async () => null });
    expect(got).toBeNull();
  });
});
