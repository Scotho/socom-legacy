// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { NEW_TAB_POINTER_WORDS, POINTER_KEY, POINTER_PROMPT_WORDS, SAYS_WHY_KEY, handledKeys, type HandledButton, type HandledKeys } from '../../src/console/grammar';
import type { ReplayWatchPad } from '../../src/modern/replays/viewerKeys';
import { prompts, type Prompt } from '../../src/console/render/legend';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, homeItems, serverItems, type Adapters, type Button, type LobbyGameView, type LobbyRoomView, type ReplayWatch } from '../../src/console/state';
import { reportDataOf } from '../../src/console/adapters/matchReport';
import type { ReplayListRow } from '../../src/console/render/replays';
import { mountShell } from './shell';

/**
 * LUI-1 (lane UI, the truthful hint bar; product track, a browser adaptation with no original, OT.R28): the hint bar
 * names only the buttons the screen's press handler takes, and every button it takes is named once. `handledKeys`
 * (`../../src/console/grammar`) is the table of what each screen's handler does with each button now; the legend's
 * prompts are filtered by it (`../../src/console/render/legend` `prompts`). These cases check both directions against
 * the table and against the handler itself: a press of a button the table leaves out changes nothing, and a press of a
 * button it holds changes something.
 */
let page: ConsolePage | null = null;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; vi.useRealTimers(); });

type Ctl = ConsolePage['ctl'];
const boot = (adapters: Adapters = sampleAdapters()): Ctl => (page = bootConsole(document, window, adapters, { keymap: true })).ctl;

/**
 * LUI-19: the sample adapters with one replay whose match is stored (the report reader joins it), Watch answering, and a
 * report reader that has read the match -- the Replays card with Match report, and the Match report screen.
 */
function withReport(): Adapters {
  const base = sampleAdapters();
  const row: ReplayListRow = { id: 'a', map: 'Frostfire', stem: 'MP2', rules: 'classic', when: '2026-10-03 21:30', length: '12:34', players: 1, names: 'Alpha', started: '2026-10-03T21:30:00.000Z' };
  const data = reportDataOf({ match: { id: 'm1', map: 'MP2', startedAt: 0 }, players: [{ name: 'Alpha', side: 0 }, { name: 'Bravo', side: 1 }] });
  let open: ReplayWatch | null = null;                               // the viewer stays open while it is watched
  const watch = (id: string): ReplayWatch => (open = { id, press() {}, focused: () => null, lock() {}, locked: () => false, close() { open = null; } });
  return {
    ...base,
    replays: { ...base.replays, view: () => ({ kind: 'ok', entries: [row] }), watch, watching: () => open },
    matchReport: { matchOf: () => 'm1', open() {}, view: () => ({ kind: 'ok', data }) },
  };
}

/** The buttons a prompt stands for: the D-pad axis, a shoulder pair, or its one press (LUI-17: L3 and SELECT, the viewer). */
function buttonsOf(p: Prompt): HandledButton[] {
  if (p.k === 'dpad-h') return ['left', 'right'];
  if (p.k === 'dpad-v') return ['up', 'down'];
  if (p.k === 'L1 R1') return ['l1', 'r1'];
  if (p.k === 'L2 R2') return ['l2', 'r2'];
  if (p.k === 'L3') return ['l3'];
  if (p.k === 'SELECT') return ['select'];
  // LUI-17 mend: a face hint with no act names its button (the world own: drawn, not clickable)
  if (!p.act && ['cross', 'circle', 'square', 'triangle'].includes(p.k)) return [p.k as Button];
  return p.act ? [p.act] : [];
}

/** The buttons the bar names by a glyph of their own (START is the cluster, never a prompt). */
const PRESSES: readonly Button[] = ['cross', 'circle', 'square', 'triangle', 'l1', 'r1', 'l2', 'r2'];

/** A press the table holds that does something a prompt can name (not a refusal that only says why). */
const acts = (keys: HandledKeys, b: HandledButton): boolean => keys[b] !== undefined && keys[b] !== SAYS_WHY_KEY;

/** Each screen the sample adapters reach, and how to get there from a fresh boot. */
/**
 * LUI-6: Server status with the server's news, the focus on the announcement card -- the screen's last pad stop, where
 * Up / Down read the card (scroll it; Up leaves at its top) and Cross does nothing.
 */
function onCard(ctl: Ctl): void {
  ctl.A.server = {
    ...ctl.A.server,
    news: () => ({ universe: { kind: 'ok', name: 'US East', users: 12, max: 400, description: '', news: [] }, announcement: { kind: 'ok', text: 'Welcome back, operators.' } }),
    loadNews: () => { /* read */ },
  };
  ctl.doAct('server');
  ctl.S.sv.row = serverItems(ctl.A).length;
}

/**
 * LUI-12: a briefing room the rooms adapter reads (the sample adapters read none), the focus on its second game -- so L1
 * and R1 each move the focus, Cross opens the game, and L2 / R2 switch the card between Details and Players.
 */
function inRoom(ctl: Ctl): void {
  const game = (id: string, name: string): LobbyGameView => ({
    kind: 'ok', id, name, room: 'r1', roomName: 'US EAST', locked: false, full: false, inProgress: false,
    facts: [{ kind: 'fact', label: 'Players', value: '2/16' }], details: [{ kind: 'fact', label: 'Map', value: 'Frostfire' }],
    players: { kind: 'names', names: ['HUSH', 'Kilo'] }, seats: [{ name: 'HUSH', side: 'seal', spectator: false }, { name: 'Kilo', side: 'terrorist', spectator: false }],
  });
  const room: LobbyRoomView = {
    kind: 'ok', id: 'r1', name: 'US EAST', locked: false, full: false, facts: [{ kind: 'fact', label: 'Players', value: '2/64' }],
    games: [
      { id: 'g1', name: 'Bravo', sub: 'Frostfire', locked: false, inProgress: false, full: false },
      { id: 'g2', name: 'Charlie', sub: 'Frostfire', locked: false, inProgress: false, full: false },
    ],
    players: { kind: 'names', names: ['HUSH', 'Kilo'] },
  };
  ctl.A.rooms = {
    ...ctl.A.rooms,
    room: (id: string) => (id === 'r1' ? room : { kind: 'gone' }),
    game: (id: string) => (id === 'g1' ? game('g1', 'Bravo') : id === 'g2' ? game('g2', 'Charlie') : { kind: 'gone' }),
  };
  ctl.S.screen = 'room'; ctl.S.lb.room = 'r1'; ctl.S.lb.row = 1;
}

const SCREENS: readonly { name: string; screen: string; go(ctl: Ctl): void; adapters?: () => Adapters }[] = [
  { name: 'Home on Play', screen: 'home', go: () => {} },
  { name: 'Home on Server status', screen: 'home', go: (ctl) => { ctl.press('down'); } },
  { name: 'Home signed out on Sign In', screen: 'home', go: (ctl) => { ctl.flipState(1); ctl.press('right'); ctl.press('down'); ctl.press('down'); ctl.press('down'); } },
  { name: 'Server status', screen: 'server', go: (ctl) => { ctl.doAct('server'); } },
  { name: 'Server status signed out', screen: 'server', go: (ctl) => { ctl.flipState(1); ctl.doAct('server'); } },
  { name: 'Server status on the announcement card', screen: 'server', go: (ctl) => { onCard(ctl); } },
  { name: 'Replays, none yet', screen: 'replays', go: (ctl) => { ctl.doAct('replays'); } },
  { name: 'Browse rooms', screen: 'rooms', go: (ctl) => { ctl.press('right'); ctl.press('cross'); } },
  { name: 'Settings, a row', screen: 'options', go: (ctl) => { ctl.doAct('opt:display'); } },
  { name: 'Settings, the tabs', screen: 'options', go: (ctl) => { ctl.doAct('opt:display'); ctl.press('circle'); } },
  { name: 'Loadouts, the sides', screen: 'loadoutSides', go: (ctl) => { ctl.doAct('loadout-sides'); } },
  { name: 'Mods', screen: 'mods', go: (ctl) => { ctl.doAct('mods'); } },
  { name: 'Briefing room on a game', screen: 'room', go: (ctl) => { inRoom(ctl); } },
  { name: 'Replays, a stored match', screen: 'replays', go: (ctl) => { ctl.doAct('replays'); }, adapters: withReport },        // LUI-19
  { name: 'Match report', screen: 'report', go: (ctl) => { ctl.doAct('replays'); ctl.press('triangle'); }, adapters: withReport },
];

/** Lets a press finish what it started (a refresh answers on a later turn, then says so on the toast). */
async function settle(): Promise<void> { for (let i = 0; i < 12; i++) await Promise.resolve(); }

describe('LUI-1: the hints shown equal the buttons the handler takes', () => {
  for (const sc of SCREENS) {
    it(`${sc.name}: every prompt is a handled button, and every handled button is named once`, () => {
      const ctl = boot(sc.adapters?.());
      sc.go(ctl);
      expect(ctl.S.screen, 'the setup reached its screen').toBe(sc.screen);
      const keys = handledKeys(ctl.S, ctl.A);
      expect(keys, 'this screen has a table').not.toBeNull();
      const shown = prompts(ctl.S, ctl.A);
      // One direction: nothing on the bar is a button the handler leaves alone (or only refuses).
      for (const p of shown) expect(buttonsOf(p).some((b) => acts(keys!, b)), `${p.k} ${p.label}`).toBe(true);
      // No two prompts for one thing (the Server screen once offered Refresh on Cross and on Square).
      const done = shown.filter((p) => !p.k.startsWith('dpad') && p.act).map((p) => keys![p.act!]);
      expect(new Set(done).size, done.join(', ')).toBe(done.length);
      // The other direction: every button the handler acts on is on the bar, itself or by the one thing it does.
      const named = new Set(shown.flatMap((p) => buttonsOf(p).map((b) => keys![b])));
      for (const b of PRESSES) if (acts(keys!, b)) expect(shown.some((p) => buttonsOf(p).includes(b)) || named.has(keys![b]), `${b}: ${keys![b]}`).toBe(true);
    });

    it(`${sc.name}: a button outside the table changes nothing; a button in it changes something`, async () => {
      for (const b of PRESSES) {
        page?.dispose(); page = null; mountShell(document);
        const ctl = boot(sc.adapters?.());
        sc.go(ctl);
        const keys = handledKeys(ctl.S, ctl.A)!;
        if (keys[b] === SAYS_WHY_KEY) continue;                         // a refusal says why on the warn line, by design
        const before = JSON.stringify(ctl.S);
        ctl.press(b);
        await settle();
        const after = JSON.stringify(ctl.S);
        if (keys[b] === undefined) expect(after, `${b} is not in the table, so it must do nothing`).toBe(before);
        else expect(after, `${b} is in the table as ${keys[b]}, so it must do something`).not.toBe(before);
      }
    });
  }
});

describe('LUI-1: the cases the owner saw', () => {
  it('Server status offers Refresh once, on Cross, and Triangle the account', () => {
    const ctl = boot();
    ctl.doAct('server');
    const shown = prompts(ctl.S, ctl.A).map((p) => [p.k, p.label]);
    expect(shown.filter(([, l]) => l === 'Refresh')).toEqual([['cross', 'Refresh']]);
    expect(shown).toEqual([['cross', 'Refresh'], ['circle', 'Back'], ['triangle', 'Account']]);
  });

  it('LUI-6: on the announcement card the bar says Read, offers no Cross, and names Refresh once, on Square', () => {
    const ctl = boot();
    onCard(ctl);
    const keys = handledKeys(ctl.S, ctl.A)!;
    expect([keys.cross, keys.up, keys.down, keys.l2, keys.r2]).toEqual([undefined, 'read', 'read', undefined, undefined]);
    const shown = prompts(ctl.S, ctl.A).map((p) => `${p.k} ${p.label}`).sort();
    expect(shown).toEqual(['circle Back', 'dpad-v Read', 'square Refresh', 'triangle Account']);
  });

  it("Triangle reads Sign in where it signs in, and is left off where Cross already signs in", () => {
    const ctl = boot();
    ctl.flipState(1);
    ctl.doAct('server');
    expect(prompts(ctl.S, ctl.A).map((p) => [p.k, p.label])).toContainEqual(['triangle', 'Sign in']);
    page?.dispose(); page = null; mountShell(document);
    const home = boot();
    home.flipState(1);
    home.press('right');
    home.press('down'); home.press('down'); home.press('down');               // Online: its Sign In row, whose Cross signs in
    expect(handledKeys(home.S, home.A)!.cross).toBe(handledKeys(home.S, home.A)!.triangle);
    const shown = prompts(home.S, home.A).map((p) => [p.k, p.label]);
    expect(shown).toEqual([['cross', 'Select'], ['L1 R1', 'Menu']]);
  });

  it('a row a pad cannot open says pointer on Cross, never Select, and Cross there says how', () => {
    const ctl = boot();
    const at = CATS.findIndex((c) => c.id === 'experiments');
    const i = homeItems('experiments', ctl.S, ctl.A).findIndex((x) => x.act.startsWith('page:'));
    expect(i).toBeGreaterThanOrEqual(0);
    ctl.S.cat = at;
    ctl.S.item[at] = i;
    expect(handledKeys(ctl.S, ctl.A)!.cross).toBe(POINTER_KEY);
    const cross = prompts(ctl.S, ctl.A).find((p) => p.k === 'cross');
    expect(cross?.label).toBe(POINTER_PROMPT_WORDS);
    ctl.padPress('cross');
    expect(ctl.S.legendError).toBe(NEW_TAB_POINTER_WORDS);
  });

  it('a Cross that only says why is not offered (the sides of Loadouts with no loadouts reader)', () => {
    const ctl = boot();
    ctl.doAct('loadout-sides');
    expect(handledKeys(ctl.S, ctl.A)!.cross).toBe(SAYS_WHY_KEY);
    expect(prompts(ctl.S, ctl.A).some((p) => p.k === 'cross')).toBe(false);
  });

  it('with the account menu open only Circle works, so only Circle is named', () => {
    const ctl = boot();
    ctl.S.accountOpen = true;
    expect(handledKeys(ctl.S, ctl.A)).toEqual({ circle: 'close' });
    expect(prompts(ctl.S, ctl.A).map((p) => [p.k, p.label])).toEqual([['circle', 'Close']]);
  });

  it('the Settings tabs name L1 R1 as the rows do, since the handler steps the tab from either', () => {
    const ctl = boot();
    ctl.doAct('opt:display');
    ctl.press('circle');
    expect(prompts(ctl.S, ctl.A).map((p) => [p.k, p.label])).toEqual([['cross', 'Open'], ['circle', 'Back'], ['L1 R1', 'Category'], ['triangle', 'Account']]);
  });
});

/**
 * LUI-17 (RB.R9; the plan row LUI-17): the replay viewer over the page is a screen of the table too. Its handler is the
 * viewer overlay branch of `press` (and, for START held and L3, the pad read each frame): the D-pad walks the viewer
 * controls, Cross presses the focused one, Circle closes (an inner layer first), START plays and pauses, L1 / R1 step
 * 10 s, L2 / R2 the rounds, L3 the followed player next kill, SELECT the world scoreboard (the world reads it; the bar
 * names it). With the replay menu open: the walk, Cross, and Circle or START to close it. Triangle and Square are the
 * world own, never the console handler. Here the handle is a fake: what each press asks of it is the check.
 */
describe('LUI-17: the replay viewer hints equal the buttons its handler takes', () => {
  type FakeWatch = ReplayWatchPad & { id: string; press: ReturnType<typeof vi.fn>; pad: ReturnType<typeof vi.fn>; back: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; focused(): { kind: 'control' | 'seek'; label: string } | null; lock(): void; locked(): boolean };
  const watching = (ctl: Ctl, o: { menu?: boolean; on?: 'control' | 'seek' | null; world?: boolean } = {}): FakeWatch => {
    const w: FakeWatch = {
      id: 'r1', press: vi.fn(), pad: vi.fn(), back: vi.fn(() => false), close: vi.fn(), lock: () => {}, locked: () => false,
      menuOpen: () => o.menu === true, mapped: () => true, worldFocused: () => o.world === true,
      focused: () => (o.on === null ? null : o.on === 'seek' ? { kind: 'seek', label: '10 seconds' } : { kind: 'control', label: 'Pause' }),
    };
    ctl.A.replays = { ...ctl.A.replays, watching: () => w };
    ctl.S.overlay = 'viewer';
    return w;
  };
  const ALL: readonly Button[] = [...PRESSES, 'options', 'up', 'down', 'left', 'right'];

  // LUI-17 mend: the world focused (its surface clicked) -- the adapter then names no focused control (`focused` null)
  for (const o of [{ menu: false, on: 'control', world: false }, { menu: false, on: 'seek', world: false }, { menu: true, on: 'control', world: false }, { menu: false, on: null, world: true }] as const) {
    const name = o.world ? 'the viewer, the focus on the world' : `${o.menu ? 'the menu open' : 'the viewer'}, the focus on ${o.on === 'seek' ? 'the seek bar' : 'a control'}`;
    it(`${name}: every prompt is a handled button, and every handled button is named once`, () => {
      const ctl = boot();
      watching(ctl, o);
      const keys = handledKeys(ctl.S, ctl.A);
      expect(keys, 'the viewer has a table').not.toBeNull();
      const shown = prompts(ctl.S, ctl.A);
      for (const p of shown) expect(buttonsOf(p).some((b) => acts(keys!, b)), `${p.k} ${p.label}`).toBe(true);
      const done = shown.filter((p) => !p.k.startsWith('dpad') && p.act).map((p) => keys![p.act!]);
      expect(new Set(done).size, done.join(', ')).toBe(done.length);
      const named = new Set(shown.flatMap((p) => buttonsOf(p).map((b) => keys![b])));
      for (const b of [...PRESSES, 'l3', 'select'] as const) if (acts(keys!, b)) expect(shown.some((p) => buttonsOf(p).includes(b)) || named.has(keys![b]), `${b}: ${keys![b]}`).toBe(true);
    });

    it(`${name}: a button outside the table asks nothing of the viewer; a button in it asks something`, () => {
      for (const b of ALL) {
        page?.dispose(); page = null; mountShell(document);
        const ctl = boot();
        const w = watching(ctl, o);
        const keys = handledKeys(ctl.S, ctl.A)!;
        ctl.press(b);
        const asked = w.press.mock.calls.length + w.pad.mock.calls.length + w.back.mock.calls.length + w.close.mock.calls.length;
        // LUI-17 mend: a world press (`world-...`) is the world own -- the frame reads it -- so it asks nothing of the viewer
        if (keys[b] === undefined || keys[b]!.startsWith('world-')) expect(asked, `${b} is not the viewer press (${keys[b] ?? 'none'}), so it must ask nothing`).toBe(0);
        else expect(asked, `${b} is in the table as ${keys[b]}, so it must ask something`).toBeGreaterThan(0);
      }
    });
  }

  it('the viewer bar: the focused control, Back, then the pad map; with the menu open, Back alone beside Cross', () => {
    const ctl = boot();
    watching(ctl);
    expect(prompts(ctl.S, ctl.A).map((p) => [p.k, p.label])).toEqual([
      ['cross', 'Pause'], ['circle', 'Back'], ['START', 'Menu'], ['L1 R1', 'Back / on 10 seconds'], ['L2 R2', 'Round'], ['L3', 'Next kill'], ['SELECT', 'Scoreboard'],
    ]);
    const keys = handledKeys(ctl.S, ctl.A)!;
    expect([keys.triangle, keys.square]).toEqual([undefined, undefined]);   // the world own
    page?.dispose(); page = null; mountShell(document);
    const open = boot();
    watching(open, { menu: true });
    expect(prompts(open.S, open.A).map((p) => [p.k, p.label])).toEqual([['cross', 'Pause'], ['circle', 'Back']]);
  });

  it('LUI-17 mend: the world focused -- the bar names the world buttons truthfully and Circle Back; Circle and Cross never leave a short bar', () => {
    const ctl = boot();
    watching(ctl, { on: null, world: true });
    expect(prompts(ctl.S, ctl.A).map((p) => [p.k, p.label])).toEqual([
      ['cross', 'Free camera'], ['circle', 'Back'], ['START', 'Menu'], ['dpad-h', 'Previous / next player'], ['dpad-v', 'Scenic view'],
      ['triangle', 'The player in view'], ['square', 'Up (Free camera)'], ['SELECT', 'Scoreboard'],
    ]);
    const keys = handledKeys(ctl.S, ctl.A)!;
    expect([keys.options, keys.l1, keys.r1, keys.l2, keys.r2, keys.l3]).toEqual(['menu', undefined, undefined, undefined, undefined, undefined]);
    // after LUI-16 8872231664 a click on a shown hint is its press: the world hints only name what the world does, so only
    // Back is clickable (its click is the way back, as the pad Circle)
    expect(prompts(ctl.S, ctl.A).filter((p) => p.act !== null).map((p) => [p.k, p.act])).toEqual([['circle', 'circle'], ['START', 'options']]);
    const narrow = prompts(ctl.S, ctl.A, false, { w: 844, h: 390 }).map((p) => p.k);
    expect(narrow).toContain('cross');
    expect(narrow).toContain('circle');
  });
});

/**
 * LUI-1, the box run at 67c1913088 (`lr45Close.test.ts` N6): a true hint can still be too wide for the bar. On the short
 * landscape bar (the legend CSS tightened bar, `console.css` `(width > 760px) and (max-height: 550px)`) the prompts that
 * do not fit beside the marks and START leave by their rank, the least important first (`render/legend` `PROMPT_RANK`):
 * the Triangle the legend adds for the account goes first, then Page. A hint left out is not a lie; the handler still
 * takes the button. Elsewhere every true hint is shown.
 */
describe('LUI-1: on a narrow bar the least important true hint gives way', () => {
  const settings = (view: { w: number; h: number }): string[] => {
    const ctl = boot();
    ctl.doAct('opt:display');
    ctl.S.input = 'pad';
    return prompts(ctl.S, ctl.A, true, view).map((p) => p.label);
  };
  for (const [w, h] of [[844, 390], [915, 412]] as const) {
    it(`${w}x${h}: Settings names Change, Back, Reset to default, L1 R1 and L2 R2, and leaves out Account`, () => {
      expect(settings({ w, h })).toEqual(['Change', 'Back', 'Reset to default', 'Category', 'Page']);
    });
  }
  it('1280x720: the bar is not the short one, so Settings names Account too', () => {
    expect(settings({ w: 1280, h: 720 })).toEqual(['Change', 'Back', 'Reset to default', 'Category', 'Account', 'Page']);
  });
  it('844x390: a screen whose hints fit keeps its Account (the rule is by width, not by screen)', () => {
    const ctl = boot();
    ctl.doAct('server');
    expect(prompts(ctl.S, ctl.A, false, { w: 844, h: 390 }).map((p) => p.label)).toEqual(['Refresh', 'Back', 'Account']);
  });
});

/**
 * LUI-14 (the Service record on the Browse template): the page changes no button, so its hints stay the handler ones
 * (`pressProfile`, the record branch): the D-pad walks the rows, Circle goes back, Square reads the page again, Triangle
 * the account, Cross only on a refusal (Try again) or signed out (Sign in). The sample adapters hold no profile, so the
 * case gives one: a record read, and the standing beside it.
 */
describe('LUI-14: the Service record names only what its handler takes', () => {
  const ok = { kind: 'signed-in', name: 'Hawk', rank: null, record: { kind: 'ok', clan: 'Delta', friends: 3, ignored: 1, ladder: 'Posted', note: null, rows: [{ label: 'SCORE:', value: '120' }, { label: 'KILLS:', value: '9' }] }, loadouts: { kind: 'ok', missions: [] } };
  const failed = { ...ok, record: { kind: 'failed', words: 'Server unavailable.' } };
  const bootRecord = (view: unknown): { ctl: Ctl; retry: ReturnType<typeof vi.fn> } => {
    const A = sampleAdapters();
    const retry = vi.fn();
    A.profile = {
      open: () => {}, record: () => view, standing: () => null, retry, locked: () => null, follow: () => {},
      personas: () => ({ kind: 'unreadable', line: '' }), editor: () => ({ kind: 'gone' }),
    } as unknown as NonNullable<typeof A.profile>;
    const ctl = (page = bootConsole(document, window, A, { keymap: true })).ctl;
    ctl.doAct('record');
    return { ctl, retry };
  };
  for (const [label, view, cross] of [['read', ok, undefined], ['refused', failed, 'retry-record']] as const) {
    it(`${label}: every prompt a handled button, every handled press on the bar; Cross ${cross ?? 'none'}`, () => {
      const { ctl } = bootRecord(view);
      expect(ctl.S.screen).toBe('record');
      const keys = handledKeys(ctl.S, ctl.A)!;
      expect(keys.cross).toBe(cross);
      expect(keys.square).toBe('retry-record');
      const shown = prompts(ctl.S, ctl.A);
      for (const p of shown) expect(buttonsOf(p).some((b) => acts(keys, b)), `${p.k} ${p.label}`).toBe(true);
      // As LUI-1 holds every screen: a handled press is on the bar itself, or by the one thing it does (refused, Cross and
      // Square are both retry-record, so the bar names that action once, on Cross).
      const named = new Set(shown.flatMap((p) => buttonsOf(p).map((b) => keys[b])));
      for (const b of PRESSES) if (acts(keys, b)) expect(shown.some((p) => buttonsOf(p).includes(b)) || named.has(keys[b]), `${b}: ${keys[b]}`).toBe(true);
      if (cross) expect(shown.filter((p) => p.act && keys[p.act] === 'retry-record').map((p) => p.k)).toEqual(['cross']);
    });
  }
  it('a button outside the table changes nothing; Square and a refused Cross read the page again', async () => {
    for (const b of PRESSES) {
      page?.dispose(); page = null; mountShell(document);
      const { ctl, retry } = bootRecord(failed);
      const keys = handledKeys(ctl.S, ctl.A)!;
      const before = JSON.stringify(ctl.S);
      ctl.press(b);
      await settle();
      if (keys[b] === undefined) {
        expect(JSON.stringify(ctl.S), `${b} is not in the table`).toBe(before);
        expect(retry, b).not.toHaveBeenCalled();
      } else if (keys[b] === 'retry-record') expect(retry, b).toHaveBeenCalledTimes(1);
      else expect(JSON.stringify(ctl.S), `${b} is in the table as ${keys[b]}`).not.toBe(before);
    }
  });
});
