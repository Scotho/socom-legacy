// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_SET_VERSION, SOCOM2_US_BOOT } from '@s2u/archive';
import { bootConsole, type ConsolePage } from '../../../src/console/app';
import { KEPT_DISC_TITLE, liveDisc, type LiveDisc } from '../../../src/console/adapters/disc';
import { ARMING_MS, handledKeys } from '../../../src/console/grammar';
import { prompts } from '../../../src/console/render/legend';
import { liveReplayPageDisc } from '../../../src/console/render/replayPublic';
import { sampleAdapters } from '../../../src/console/sampleAdapters';
import {
  CHECKING_DISC_WORDS, DEPLOY_NEED_WORDS, HOME_CATEGORY, KEPT_CHECK_LINE, LAUNCH_DEPLOY_ROW, PLAY_LABEL, PLAY_NEED_WORDS, START_CHECKING_WORDS, START_HELD_WORDS,
  discOutWords, loadoutSideItems, pageHold, playNeed, type Adapters, type LaunchResult,
} from '../../../src/console/state';
import type { DiscExtractRecord, ExtractEnv, ExtractionState } from '../../../src/discExtract';
import { noteKeptDisc } from '../../../src/discPrompt';
import { publishDiscImage } from '../../../src/modern/discImage';
import { publishDisc, readDisc } from '../../../src/modern/discStore';
import { DISC_EXTRACT_SLOT, type RecordStore } from '../../../src/pageStore';
import { FakeOpfs, FakeStorage } from '../../discExtractFakes';
import { discStep } from '../discStep';
import { mountShell } from '../shell';

/**
 * KEPT-DISC-WAIT (LATER 3239): after a page load the launcher checks the disc kept in this browser, and until that ended
 * it said "disc needed" and refused Play. While the check runs it says the disc is being read,
 * and a START pressed then goes ahead when the check is done -- or asks for the disc when there is none; Circle still
 * cancels, as does leaving the screen or giving another disc. A first visit, with no record, never says a disc is being
 * read, and no screen says one is needed before the browser has been asked. A browser adaptation with no original.
 */

const record = (): DiscExtractRecord => ({
  v: 1, readSet: READ_SET_VERSION, identity: { boot: SOCOM2_US_BOOT, ver: '1.02', vmode: 'NTSC' }, backend: 'opfs', dir: 'SCUS_972.75-1.02-NTSC',
  files: [{ path: 'SYSTEM.CNF', size: 60, sha256: 'a'.repeat(64), done: true }], total: 60, persisted: true, started: 1, when: 2,
});
const settle = async (ms = 0): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  if (ms) await new Promise((r) => setTimeout(r, ms));
};

let page: ConsolePage | null = null;
let live: LiveDisc | null = null;
beforeEach(() => { publishDisc(document, { state: 'empty', filename: null }); publishDiscImage(document, null); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; live?.dispose(); live = null; noteKeptDisc(null); vi.restoreAllMocks(); });

/** A browser's storage: the record held until `read` when asked, the check of its files until `answer`. */
function storage(o: { kept?: boolean; holdRecord?: boolean } = {}) {
  const slot = new Map<string, unknown>(o.kept === false ? [] : [[DISC_EXTRACT_SLOT, record()]]);
  let read = (): void => {};
  const gate = o.holdRecord ? new Promise<void>((r) => { read = r; }) : Promise.resolve();
  const records: RecordStore = { get: async (k) => { await gate; return slot.get(k); }, put: async () => {}, delete: async (k) => { slot.delete(k); } };
  const env: ExtractEnv = { records, storage: new FakeStorage(new FakeOpfs()), idb: () => null };
  let answer = (_: ExtractionState): void => {};
  const files = new Promise<ExtractionState>((r) => { answer = r; });
  return { slot, env, files, read: () => { read(); }, answer: async (s: ExtractionState) => { answer(s); await settle(); } };
}

/** The page at a load over that storage. */
async function atLoad(o: { kept?: boolean; holdRecord?: boolean; mode?: 'page' | 'overlay'; pad?: boolean } = {}) {
  const { slot, env, files, read, answer } = storage(o);
  const said: string[] = [];
  live = liveDisc(document, () => { page?.render(); }, { extraction: { env, state: () => files } });
  const disc = live;
  const run = vi.fn(() => new Promise<LaunchResult>(() => {}));
  const A: Adapters = {
    ...sampleAdapters(), data: 'live', states: undefined, disc, launch: { run, cancel: vi.fn() },
    controls: { ready: () => o.pad !== false, line: () => '', reason: () => 'Connect a controller to start.' },
  };
  page = bootConsole(document, window, A, { keymap: true, ...(o.mode ? { mode: o.mode } : {}) });
  const ctl = page.ctl;
  ctl.S.cat = HOME_CATEGORY;
  const word = (): string => {
    const w = document.querySelector('#legend .cx-mark[data-mark="disc"] .cx-mark__word')?.textContent ?? '';
    said.push(w);
    return w;
  };
  const click = vi.spyOn(document.getElementById('disc-page-file') as HTMLInputElement, 'click').mockImplementation(() => {});
  await settle();
  page.render();
  return { slot, ctl, disc, run, read, answer, word, said, click };
}
const cross = (): string => prompts(page!.ctl.S, page!.ctl.A).find((p) => p.k === 'cross')?.label ?? '';
/** What the bar names Circle, each time it does. */
const circle = (): string[] => prompts(page!.ctl.S, page!.ctl.A).filter((p) => p.k === 'circle').map((p) => p.label);
const line = (): string => document.querySelector('#legend .cx-legend__error')?.textContent ?? '';

describe('the launcher while the kept disc is checked', () => {
  it('says the disc is being read, never that one is needed; then ready', async () => {
    const r = await atLoad();
    expect(r.disc.state()).toBe('reading');
    expect(r.word()).toBe('Reading disc');
    expect(discStep(page!)).toMatchObject({ state: 'READING', sub: KEPT_CHECK_LINE });
    expect(playNeed(r.ctl.S, r.ctl.A)).toBe('reading');
    expect(cross()).toBe(PLAY_NEED_WORDS.reading);
    await r.answer('whole');
    expect(r.disc.state()).toBe('ready');
    expect(readDisc(document)).toMatchObject({ state: 'ready', filename: KEPT_DISC_TITLE });
    expect(r.word()).toBe('Disc ready');
  });

  it('before the browser has said whether a disc is kept: neither needed nor being read', async () => {
    for (const kept of [true, false]) {
      const r = await atLoad({ kept, holdRecord: true });
      expect(r.word(), `kept ${kept}`).toBe('Disc');
      expect(cross(), `kept ${kept}`).toBe(PLAY_LABEL);
      expect(discStep(page!), `kept ${kept}`).toMatchObject({ state: '', sub: `${CHECKING_DISC_WORDS}…` });
      r.read();
      await settle();
      expect(r.word(), `kept ${kept}`).toBe(kept ? 'Reading disc' : 'Disc');
      page!.dispose(); live!.dispose(); mountShell(document);
    }
  });

  it('a first visit: no word of a disc being read, before the record is read or after', async () => {
    const r = await atLoad({ kept: false, holdRecord: true });
    r.word();
    r.read();
    await settle();
    r.word();
    await r.answer('none');
    expect(r.word()).toBe('Choose disc');
    expect(r.said).not.toContain('Reading disc');
    expect(cross()).toBe(PLAY_NEED_WORDS.disc);
  });

  it('Deploy, Loadouts and the lists say checking, then being read; needed only once it is', async () => {
    const r = await atLoad({ holdRecord: true });
    const said = (): string[] => {
      r.ctl.openCheck();
      r.ctl.S.chk.row = LAUNCH_DEPLOY_ROW;
      page!.render();
      const deploy = cross();
      r.ctl.checkAct(LAUNCH_DEPLOY_ROW);
      const why = r.ctl.S.legendError;
      r.ctl.closeCheck();
      return [deploy, why, loadoutSideItems(r.ctl.A)[0]!.sub, discOutWords(r.ctl.A)];
    };
    expect(said()).toEqual([DEPLOY_NEED_WORDS.checking, 'Checking for your disc.', 'Checking for your disc', 'Checking disc']);
    r.read();
    await settle();
    expect(said()).toEqual([DEPLOY_NEED_WORDS.reading, 'Your disc is still being read.', 'Your disc is still being read', 'Reading disc']);
    await r.answer('evicted');
    expect(said()).toEqual([DEPLOY_NEED_WORDS.disc, 'Disc required', 'Choose your disc to read mission loadouts', 'Needs disc']);
  });

  it('the record is read again when the check ends: a kept disc deleted meanwhile is not brought back', async () => {
    const r = await atLoad();
    r.slot.clear();
    await r.answer('whole');
    expect(r.disc.state()).toBe('empty');
    expect(r.disc.kept()).toBeNull();
  });

  it('nothing is held as unsaved: the check would run again on the next load', async () => {
    const r = await atLoad();
    expect(pageHold(r.ctl.S, r.ctl.A)).toBeNull();
  });

  it('the player can still choose another disc while the check runs', async () => {
    const r = await atLoad();
    r.ctl.chooseDisc();
    expect(r.click).toHaveBeenCalledTimes(1);
  });
});

describe('START pressed while the kept disc is checked', () => {
  for (const [name, press] of [['START', 'options'], ['Cross on Play', 'cross']] as const) {
    it(`${name}: no disc check opens, and it goes ahead when the disc is found`, async () => {
      const r = await atLoad();
      r.ctl.press(press);
      expect(r.ctl.S.chk.open).toBe(false);
      expect(r.ctl.S.start).toBe('idle');
      expect(line()).toBe(START_HELD_WORDS);
      expect(circle()).toEqual(['Cancel']);
      await r.answer('whole');
      expect(r.ctl.S.start).toBe('arming');
      expect(line()).toBe('');
      await settle(ARMING_MS + 5);
      expect(r.run).toHaveBeenCalledTimes(1);
    });
  }

  it('pressed twice, it launches once', async () => {
    const r = await atLoad();
    r.ctl.press('options');
    r.ctl.press('cross');
    await r.answer('whole');
    await settle(ARMING_MS + 5);
    expect(r.run).toHaveBeenCalledTimes(1);
  });

  it('the copy gone: Play asks for the disc as it does today, START says to choose one', async () => {
    let r = await atLoad();
    r.ctl.press('cross');
    await r.answer('evicted');
    expect(r.ctl.S.chk.open).toBe(true);
    expect(r.ctl.S.start).toBe('idle');
    page!.dispose(); live!.dispose(); mountShell(document);
    r = await atLoad();
    r.ctl.press('options');
    await r.answer('partial');
    expect(line()).toMatch(/^Choose your disc image first/);
    expect(r.run).not.toHaveBeenCalled();
  });

  it('pressed before the record is read, on a first visit: the disc is asked for once the record says there is none', async () => {
    const r = await atLoad({ kept: false, holdRecord: true });
    r.ctl.press('cross');
    expect(r.ctl.S.chk.open).toBe(false);
    expect(line()).toBe(START_CHECKING_WORDS);
    expect(line()).not.toMatch(/read|starts/i);                     // there may be no disc here
    r.read();
    await r.answer('none');
    expect(r.ctl.S.chk.open).toBe(true);
  });

  it('Circle cancels it: the check ends and nothing starts', async () => {
    const r = await atLoad();
    r.ctl.press('options');
    r.ctl.press('circle');
    expect(line()).toBe('');
    await r.answer('whole');
    await settle(ARMING_MS + 5);
    expect(r.ctl.S.start).toBe('idle');
    expect(r.run).not.toHaveBeenCalled();
  });

  it('with no controller the line promises no start: it says to connect one, and START says so after', async () => {
    const r = await atLoad({ pad: false });
    r.ctl.press('options');
    expect(line()).toBe('Reading your disc. Connect a controller to start.');
    await r.answer('whole');
    expect(line()).toBe('Connect a controller to start.');
    expect(r.ctl.S.start).toBe('idle');
  });

  it('the bar names Circle for what it does on every screen a START is held on, and its own word is back after', async () => {
    for (const [screen, own] of [['home', []], ['rooms', ['Back']], ['replays', ['Back']], ['server', ['Back']]] as const) {
      const r = await atLoad();
      r.ctl.S.screen = screen;
      page!.render();
      expect(circle(), screen).toEqual(own);
      r.ctl.press('options');
      expect(circle(), screen).toEqual(['Cancel']);
      expect(document.querySelector('#legend .cx-prompt[data-b="circle"]')?.textContent, `${screen}: a button to press`).toContain('Cancel');
      expect(handledKeys(r.ctl.S, r.ctl.A)!.circle, screen).toBe('cancel-start');
      r.ctl.press('circle');
      expect(r.ctl.S.screen, screen).toBe(screen);
      expect(circle(), screen).toEqual(own);
      page!.dispose(); live!.dispose(); mountShell(document);
    }
  });

  // One test for each, so that every one starts from the empty disc `beforeEach` publishes: the first ends with one ready.
  for (const [where, leave] of [
    ['category', (c: ConsolePage['ctl']) => { c.press('r1'); }],
    ['screen', (c: ConsolePage['ctl']) => { c.S.screen = 'server'; page!.render(); }],
  ] as const) {
    it(`leaving for another ${where} lets it go: nothing is launched from there, nor on coming back`, async () => {
      const r = await atLoad();
      r.ctl.press('options');
      expect(r.ctl.S.startHeld).toBe(true);
      leave(r.ctl);
      expect(r.ctl.S.startHeld).toBe(false);
      expect(line()).toBe('');
      r.ctl.S.screen = 'home';
      r.ctl.S.cat = HOME_CATEGORY;
      page!.render();
      await r.answer('whole');
      await settle(ARMING_MS + 5);
      expect(r.run).not.toHaveBeenCalled();
    });
  }

  it('a disc dropped on the page lets it go, though it is refused before the check ends', async () => {
    const r = await atLoad();
    r.ctl.press('options');
    publishDisc(document, { state: 'reading', filename: null });
    expect(r.ctl.S.startHeld).toBe(false);
    publishDisc(document, { state: 'error', filename: null });
    await r.answer('whole');
    await settle(ARMING_MS + 5);
    expect(r.run).not.toHaveBeenCalled();
  });

  it('over a game page or the test room (the overlay) no START is held: Circle is the way back to the game', async () => {
    const r = await atLoad({ mode: 'overlay' });
    r.ctl.press('options');
    expect(r.ctl.S.startHeld).toBe(false);
    expect(line()).toBe('');
    expect(circle()).toEqual(['Back to game']);
  });

  it('a dialog opened meanwhile takes it: nothing starts under it', async () => {
    const r = await atLoad();
    r.ctl.press('options');
    r.ctl.S.overlay = 'install';
    page!.render();
    await r.answer('whole');
    await settle(ARMING_MS + 5);
    expect(r.ctl.S.start).toBe('idle');
    expect(r.run).not.toHaveBeenCalled();
  });
});

describe('the public replay page\'s own check', () => {
  it('checking, then being read, then ready; with none kept it asks once the browser has said so', async () => {
    for (const kept of [true, false]) {
      publishDisc(document, { state: 'empty', filename: null });
      const r = storage({ kept, holdRecord: true });
      const d = liveReplayPageDisc(document, { env: r.env, state: () => r.files });
      const drawn = vi.fn();
      d.onChange(drawn);
      await settle(20);
      expect([d.state(), d.checking!()], `kept ${kept}`).toEqual(['empty', true]);
      r.read();
      await settle();
      expect([d.state(), d.checking!()], `kept ${kept}`).toEqual([kept ? 'reading' : 'empty', true]);
      await r.answer(kept ? 'whole' : 'none');
      expect([d.state(), d.checking!()], `kept ${kept}`).toEqual([kept ? 'ready' : 'empty', false]);
      expect(drawn).toHaveBeenCalled();
      expect(readDisc(document).state, 'the page reads its own answer, not a launcher\'s').toBe('empty');
    }
  });
});
