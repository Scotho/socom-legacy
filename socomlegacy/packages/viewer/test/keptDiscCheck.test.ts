import { beforeEach, describe, expect, it } from 'vitest';
import { READ_SET_VERSION, SOCOM2_US_BOOT } from '@s2u/archive';
import type { DiscExtractRecord, ExtractEnv } from '../src/discExtract';
import { checkKeptDisc, extractionState } from '../src/discExtractRecord';
import { EXTRACT_ROOT } from '../src/discExtractStore';
import { DISC_EXTRACT_SLOT, type RecordStore } from '../src/pageStore';
import { FakeOpfs, FakeStorage } from './discExtractFakes';

/**
 * KEPT-DISC-WAIT (LATER 3239) and TESTROOM-KEPT-DISC (LATER 2469): the one check a page load makes of the disc kept in
 * this browser (`checkKeptDisc`), shared by the launcher and the test room -- the record first, then its files' sizes --
 * and what it says between the two: only a record that says the disc is whole is worth telling the visitor about while its
 * files are checked. A browser adaptation with no original; synthetic bytes, no game data.
 */

const DIR = 'SCUS_972.75-1.02-NTSC';
const FILES = [['SYSTEM.CNF', 60], ['RUN/MP2.ZDB', 940], ['RUN/SOUNDS/BNKSTORE.ZAR', 128]] as const;
const record = (over: Partial<DiscExtractRecord> = {}, done = true): DiscExtractRecord => ({
  v: 1, readSet: READ_SET_VERSION, identity: { boot: SOCOM2_US_BOOT, ver: '1.02', vmode: 'NTSC' }, backend: 'opfs', dir: DIR,
  files: FILES.map(([path, size]) => ({ path, size, sha256: done ? 'a'.repeat(64) : null, done })),
  total: 1128, persisted: true, started: 1, when: done ? 2 : null, ...over,
});

let fs: FakeOpfs;
let env: ExtractEnv;
let map: Map<string, unknown>;
/** What happened, in order: `record` the slot read, `root` the file system asked for, `whole` the caller told. */
let log: string[];

beforeEach(async () => {
  fs = new FakeOpfs();
  log = [];
  map = new Map();
  const storage = new FakeStorage(fs);
  const root = storage.getDirectory.bind(storage);
  storage.getDirectory = () => { log.push('root'); return root(); };
  const records: RecordStore = {
    get: async (k) => { log.push('record'); return map.get(k); }, put: async (k, v) => { map.set(k, v); }, delete: async (k) => { map.delete(k); },
  };
  env = { records, storage, idb: () => null };
});

/** The files stored as the record says them. */
async function store(): Promise<void> {
  const base = await (await fs.root.getDirectoryHandle(EXTRACT_ROOT, { create: true })).getDirectoryHandle(DIR, { create: true });
  for (const [path, size] of FILES) {
    const parts = path.split('/');
    let at = base;
    for (const p of parts.slice(0, -1)) at = await at.getDirectoryHandle(p, { create: true });
    (await at.getFileHandle(parts.at(-1)!, { create: true })).data = new Uint8Array(size);
  }
}
const check = (): ReturnType<typeof checkKeptDisc> => checkKeptDisc(env, { whole: () => { log.push('whole'); } });

describe('checkKeptDisc: the record, then its files', () => {
  it('a kept disc: the caller is told once the record says it is whole, before any file is looked at', async () => {
    map.set(DISC_EXTRACT_SLOT, record());
    await store();
    const found = await check();
    expect(found.state).toBe('whole');
    expect(found.record).toEqual(record());
    expect(log.slice(0, 3)).toEqual(['record', 'whole', 'root']);
    expect(log.filter((l) => l === 'record')).toHaveLength(1);        // one read of the record answers both
    expect(log.filter((l) => l === 'whole')).toHaveLength(1);
  });

  it('no record: nothing is said and the file system is never asked (a first visit)', async () => {
    expect(await check()).toEqual({ record: null, state: 'none' });
    expect(log).toEqual(['record']);
  });

  it('a record that cannot be whole says nothing: files still to copy, or made under another read set', async () => {
    map.set(DISC_EXTRACT_SLOT, record({}, false));
    await store();
    expect((await check()).state).toBe('partial');
    map.set(DISC_EXTRACT_SLOT, record({ readSet: READ_SET_VERSION - 1 }));
    expect((await check()).state).toBe('partial');
    expect(log).not.toContain('whole');
  });

  it('a record that says whole over files gone or short: told, then evicted or partial', async () => {
    map.set(DISC_EXTRACT_SLOT, record());
    expect((await check()).state).toBe('evicted');
    expect(log).toContain('whole');
    await store();
    fs.lose.set('MP2.ZDB', 1);
    expect((await check()).state).toBe('partial');
  });

  it('extractionState is the same check', async () => {
    map.set(DISC_EXTRACT_SLOT, record());
    await store();
    expect(await extractionState(env)).toBe('whole');
  });
});
