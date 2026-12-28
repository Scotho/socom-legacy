// @vitest-environment jsdom
import { IDBFactory, IDBTransaction } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installXboxDiagnostics } from '../src/xboxDiagnostics';
import { noteXboxMemory } from '../src/xboxMemoryTrace';
import { furthestRuns, XBOX_PROGRAMS_CURRENT_KEY, XBOX_PROGRAMS_HISTORY_KEY, type ProgramRun } from '../src/xboxProgramTrace';
import { openXboxRunStore, XBOX_RUNS_DB } from '../src/xboxRunStore';

const run = (startedAt: string, alive: number, end: string | null = null): ProgramRun =>
  ({ v: 1, startedAt, map: 'MP6', end, alive, hidden: false, programs: 1, pictures: 0, waiting: 0, last: [], freezes: [] });
const told = (f: IDBFactory | null): Promise<{ store: ReturnType<typeof openXboxRunStore>; texts: string[] }> =>
  new Promise((done) => { const store = openXboxRunStore(f, (texts) => { done({ store, texts }); }); });
const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
let factory: IDBFactory;
beforeEach(() => { factory = new IDBFactory(); vi.stubGlobal('indexedDB', factory); localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('the console test\'s record in the browser\'s database', () => {
  it('commits every write by itself, in the call, without waiting for the page', async () => {
    const { store } = await told(factory);
    const commit = vi.spyOn(IDBTransaction.prototype, 'commit');
    store.save('a', 'one');
    expect(commit).toHaveBeenCalledTimes(1);
    store.save('a', 'two');
    expect(commit).toHaveBeenCalledTimes(2);
    commit.mockRestore();
    await settle();
    expect((await told(factory)).texts).toEqual(['two']);
  });
  it('keeps what was written before the database was open', async () => {
    const early = openXboxRunStore(factory, () => {});
    early.save('a', 'first'); early.save('a', 'second'); early.save('b', 'other');
    await settle();
    expect((await told(factory)).texts).toEqual(['other', 'second']);
  });
  it('gives the newest first and lets the old ones go', async () => {
    const { store } = await told(factory);
    for (const k of ['1', '2', '3', '4', '5']) store.save(k, `run ${k}`);
    await settle();
    expect((await told(factory)).texts).toEqual(['run 5', 'run 4', 'run 3']);
    await settle();
    const keys = await new Promise((done) => {
      const open = factory.open(XBOX_RUNS_DB, 1);
      open.onsuccess = () => { const all = open.result.transaction('runs').objectStore('runs').getAllKeys(); all.onsuccess = () => { done(all.result); }; };
    });
    expect(keys).toEqual(['3', '4', '5']);
  });
  it('says nothing and throws nothing where there is no database, or it refuses', async () => {
    const none = openXboxRunStore(null, () => { throw new Error('never'); });
    expect(() => { none.save('a', 'x'); none.close(); }).not.toThrow();
    const refuses = { open: () => { throw new Error('refused'); } } as unknown as IDBFactory;
    expect(() => { openXboxRunStore(refuses, () => {}).save('a', 'x'); }).not.toThrow();
    const { store } = await told(factory);
    store.close();
    expect(() => { store.save('a', 'x'); }).not.toThrow();
  });
});

describe('two copies of one match', () => {
  it('the one that got further stands, whichever list it is in; the newest match first', () => {
    const old = run('2026-12-23T10:00:00.000Z', 12), full = run('2026-12-23T10:00:00.000Z', 60), later = run('2026-12-23T11:00:00.000Z', 1);
    expect(furthestRuns([old], [full, later])).toEqual([later, full]);
    expect(furthestRuns([full, later], [old])).toEqual([later, full]);
  });
  it('at one moment, the one that knows how the match ended', () => {
    const open = run('2026-12-23T10:00:00.000Z', 60), ended = run('2026-12-23T10:00:00.000Z', 60, 'left the match');
    expect(furthestRuns([open], [ended])).toEqual([ended]);
    expect(furthestRuns([ended], [open])).toEqual([ended]);
  });
});

describe('a browser that ended whole', () => {
  it('is shown by the next page from the database, where the page storage lost the match', async () => {
    const first = installXboxDiagnostics(window, '?xboxdiag=1')!;
    noteXboxMemory('match-load', { map: 'MP6' });
    await settle();
    first.dispose();
    localStorage.removeItem(XBOX_PROGRAMS_CURRENT_KEY); localStorage.removeItem(XBOX_PROGRAMS_HISTORY_KEY);   // Edge had not written them to the disk
    const second = installXboxDiagnostics(window, '?xboxdiag=1')!;
    await settle();
    const shown = document.querySelector<HTMLElement>('[data-xbox-programs]')!;
    expect(shown.hidden).toBe(false);
    expect(shown.textContent).toContain('Desert Glory');
    expect(shown.textContent).toContain('stopped without a goodbye');
    second.dispose();
  });
  it('never opens over a match that began before the database answered', async () => {
    const seed = await told(factory);
    seed.store.save('2026-12-23T10:00:00.000Z', JSON.stringify(run('2026-12-23T10:00:00.000Z', 60)));
    await settle(); seed.store.close();
    const page = installXboxDiagnostics(window, '?xboxdiag=1')!;
    noteXboxMemory('match-load', { map: 'MP2' });
    await settle();
    expect(document.querySelector<HTMLElement>('[data-xbox-programs]')!.hidden).toBe(true);
    expect(page.exportText()).toContain('2026-12-23T10:00:00.000Z');
    page.dispose();
  });
  it('without the flag no database is opened', () => {
    const open = vi.spyOn(factory, 'open');
    expect(installXboxDiagnostics(window, '')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
});

describe('with a controller alone, which reaches no button', () => {
  it.each(['match-teardown', 'graphics-lost'] as const)('%s opens the text by itself, the next load closes it', (how) => {
    const page = installXboxDiagnostics(window, '?xboxdiag=1')!;
    const shown = document.querySelector<HTMLElement>('[data-xbox-programs]')!;
    noteXboxMemory(how, {});
    expect(shown.hidden).toBe(true);                    // no match yet: nothing to show
    noteXboxMemory('match-load', { map: 'MP6' });
    expect(shown.hidden).toBe(true);
    noteXboxMemory(how, {});
    expect(shown.hidden).toBe(false);
    expect(shown.textContent).toContain(how === 'graphics-lost' ? 'graphics lost' : 'left the match');
    noteXboxMemory('match-load', { map: 'MP2' });
    expect(shown.hidden).toBe(true);
    page.dispose();
  });
  it('a second match on a map the page still holds, which tells no load, closes the text and has a record of its own', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T10:00:00.000Z') });
    try {
      const page = installXboxDiagnostics(window, '?xboxdiag=1')!;
      const shown = document.querySelector<HTMLElement>('[data-xbox-programs]')!;
      noteXboxMemory('match-load', { map: 'MP6' });
      noteXboxMemory('match-first-frame', { worldPresent: true });
      expect(JSON.parse(page.exportText()).programs).toHaveLength(1);   // one match, one record
      noteXboxMemory('match-teardown', {});
      expect(shown.hidden).toBe(false);
      vi.setSystemTime(new Date('2026-12-23T10:05:00.000Z'));
      noteXboxMemory('renderer-ready', {});
      expect(shown.hidden).toBe(true);
      noteXboxMemory('match-first-frame', { worldPresent: true });
      expect(shown.hidden).toBe(true);
      const kept = JSON.parse(page.exportText()).programs as ProgramRun[];
      expect(kept.map((r) => [r.map, r.end])).toEqual([['MP6', null], ['MP6', 'left the match']]);
      page.dispose();
    } finally { vi.useRealTimers(); }
  });
  it('graphics lost while loading stay the record and stay on screen, whatever frame is counted after them', () => {
    const page = installXboxDiagnostics(window, '?xboxdiag=1')!;
    noteXboxMemory('match-load', { map: 'MP6' });
    noteXboxMemory('renderer-ready', {});
    noteXboxMemory('graphics-lost', {});
    noteXboxMemory('match-first-frame', { worldPresent: true });
    expect(document.querySelector<HTMLElement>('[data-xbox-programs]')!.hidden).toBe(false);
    expect((JSON.parse(page.exportText()).programs as ProgramRun[]).map((r) => r.end)).toEqual(['graphics lost']);
    page.dispose();
  });
});
