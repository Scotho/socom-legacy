// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PROMPT_RANK, fitLegend, fitWhole, legendHtml, prompts, type Prompt } from '../../src/console/render/legend';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { padBarHtml, type PublicWatch } from '../../src/console/render/replayPublic';   // LUI-20: the public bar
import { createState, type Adapters, type ConsoleState, type LobbyGameView, type LobbyRoomView } from '../../src/console/state';
import { TIERS, at, declIn, fontSizeOf, rem, ruleApplies, side, words, type At, type MediaEnv } from './cascade';
import { reportDataOf } from '../../src/console/adapters/matchReport';
import type { ReplayListRow } from '../../src/console/render/replays';

/**
 * HINT-BAR-FIT (lane UI; product track, a browser adaptation with no original, OT.R28), the real render of the tip at
 * 1280x720 (`launcher-renders-2026-12-09`, the lui9c set): three hint words were cut -- the briefing room Games tab drew
 * Account under the bar's fade beside LAUNCH; its Players tab drew Page the same; Browse rooms drew "Clear tar..." with an
 * ellipsis. Two causes: the bar's prompts gave way by clipping (the last prompt shrank and ellipsized, the box faded its
 * end) instead of leaving whole; and the rank rule that drops a hint whole ran only on the short landscape bar, from a
 * model, never in the room the bar really has beside the disc chip, the device marks and START (its label grows with the
 * launch target). The rule now: a hint is drawn whole or not drawn; past the room the hints leave by rank (`PROMPT_RANK`:
 * Cross and Circle never, then the added Account, then Page, then the screen own hints from the last), measured on the
 * page after each draw (`fitLegend`) by one function (`fitWhole`). jsdom has no layout: the fit below is computed from the
 * stylesheet rules (`./cascade`), as `briefingRoomFit.test.ts` and `serverFit.test.ts` compute their cards.
 */

/** The value of `prop` on `sels` (most specific first) at `env`: the unlayered page, the system layer, the page layers. */
function css(sels: string[], prop: string, env: MediaEnv): string | null {
  for (const tier of TIERS) {
    for (const sel of sels) {
      let v: string | null = null;
      for (const r of tier) {
        if (!r.sel.includes(sel) || !ruleApplies(r, env)) continue;
        const d = declIn(r.body, prop) ?? (prop === 'column-gap' ? ((g) => (g ? (words(g)[1] ?? words(g)[0]!) : null))(declIn(r.body, 'gap')) : null);
        if (d) v = d;
      }
      if (v) return v;
    }
  }
  return null;
}
function need(sels: string[], prop: string, env: MediaEnv): string {
  const v = css(sels, prop, env);
  expect(v, `${sels.join(' / ')} ${prop} at ${env.w}x${env.h}`).not.toBeNull();
  return v!;
}
const fontRem = (sels: string[], env: MediaEnv, a: At): number => rem(fontSizeOf(need(sels, 'font', env))!, a);

/** The body face's advance a character, its bound (`lr45Close.test.ts` ADV_BODY); the label face's capitals at 0.1em spacing (ADV_START); a mono face. */
const ADV_BODY = 0.5;
const ADV_START = 0.62;
const ADV_MONO = 0.6;

/**
 * The widest action label the bar's START can show: a launch target named, and the widest briefing room name central
 * lists (`packages/central/src/rooms.ts` BRIEFING_ROOM_NAMES_READING: US CENTRAL, 10 characters).
 */
const WIDEST_START = 'Launch · US CENTRAL';
/** The disc chip's word and line, each state the legend draws (`render/legend.ts` `legendHtml`): the widest is taken. */
const CHIP_TEXTS: readonly [string, string][] = [['Disc ready', 'Change disc'], ['Reading disc', 'One moment…'], ['Check disc', 'Choose another .iso'], ['Check disc', 'Choose another folder'], ['Choose disc', 'Your own .iso'], ['Choose disc', 'Your disc folder']];

/** One prompt list item, in rem: the pill padding, the glyph-to-word gap, its negative margin, the glyph, the word. */
function promptRem(p: Prompt, env: MediaEnv, a: At): number {
  const P = ['.cx-legend .cx-prompt', '.cx-prompt'];
  const pad = need(P, 'padding', env);
  const glyph = p.k.startsWith('dpad') ? rem(need(['.cx-dpad'], 'width', env), a)
    : ['cross', 'circle', 'square', 'triangle'].includes(p.k) ? rem(need(['.cx-btn'], 'width', env), a)
      : p.k.split(' ').length * rem(need(['.cx-legend .cx-shoulder', '.cx-shoulder'], 'min-width', env), a) + (p.k.split(' ').length - 1) * rem(need(['.cx-legend .cx-shoulders', '.cx-shoulders'], 'column-gap', env), a);
  return rem(side(pad, 1), a) + rem(side(pad, 3), a) + rem(need(P, 'column-gap', env), a) + rem(need(P, 'margin-left', env), a)
    + glyph + p.label.length * ADV_BODY * fontRem(P, env, a);
}

/** START at its widest label, in rem: its padding, its play mark, its gap and its words, at least its least width. */
function startRem(env: MediaEnv, a: At): number {
  const S = ['.cx-legend .cx-start', '.cx-start'];
  const pad = need(S, 'padding', env);
  const words_ = rem(side(pad, 1), a) + rem(side(pad, 3), a) + rem(need(['.cx-start .cx-play'], 'width', env), a) + rem(need(S, 'column-gap', env), a)
    + WIDEST_START.length * ADV_START * fontRem(S, env, a);
  return Math.max(rem(need(S, 'min-width', env), a), words_);
}

/** The disc chip at its widest word or line, in rem; the two device marks (their words hidden below 1366 px). */
function chipRem(env: MediaEnv, a: At): number {
  const C = ['.cx-legend .cx-chip', '.cx-chip'];
  const pad = need(C, 'padding', env);
  const word = fontRem(['.cx-legend .cx-chip__word', '.cx-chip__word'], env, a);
  const sub = fontRem(['.cx-legend .cx-chip__sub', '.cx-chip__sub'], env, a);
  const text = Math.max(...CHIP_TEXTS.map(([w, s]) => Math.max(w.length * ADV_BODY * word, s.length * ADV_MONO * sub)));
  return rem(side(pad, 1), a) + rem(side(pad, 3), a) + rem(need(['.cx-legend .cx-chip .cx-ico', '.cx-chip .cx-ico'], 'width', env), a) + rem(need(C, 'column-gap', env), a) + text;
}
function devicesRem(env: MediaEnv, a: At): number {
  expect(css(['.cx-device__label'], 'display', env), 'the device words are hidden at this width').toBe('none');
  return 2 * rem(need(['.cx-device > .cx-ico'], 'width', env), a) + rem(need(['.cx-legend .cx-devices', '.cx-devices'], 'column-gap', env), a);
}
function marksRem(env: MediaEnv, a: At): number {
  return 3 * rem(need(['.cx-legend .cx-mark'], 'width', env), a) + 2 * rem(need(['.cx-legend .cx-marks'], 'column-gap', env), a);
}

/**
 * The room the prompts list items have, in rem: the stage less the bar's other items (the chip, the device marks and
 * START; Home and Settings draw the three marks and START) and the legend gaps between them, less the prompts' own
 * padding (the fade lies over its end padding).
 */
function itemsRoom(marked: boolean, env: MediaEnv, a: At): number {
  const gap = rem(need(['.cx-legend'], 'column-gap', env), a);
  const beside = marked ? marksRem(env, a) + startRem(env, a) + 2 * gap : chipRem(env, a) + devicesRem(env, a) + startRem(env, a) + 3 * gap;
  const pad = need(['.cx-legend .cx-prompts'], 'padding', env);
  return a.bar - beside - rem(side(pad, 1), a) - rem(side(pad, 3), a);
}

const ROOM: LobbyRoomView = {
  kind: 'ok', id: 'r1', name: 'US CENTRAL', locked: false, full: false,
  facts: [{ kind: 'fact', label: 'Players', value: '6/256' }, { kind: 'fact', label: 'Ranks', value: 'Every rank' }],
  games: [{ id: 'g1', name: 'Test game A', sub: 'Frostfire', locked: false, inProgress: false, full: false }],
  players: { kind: 'names', names: ['testtango01', 'testtango02'] },
};
const GAME: LobbyGameView = {
  kind: 'ok', id: 'g1', name: 'Test game A', room: 'r1', roomName: 'US CENTRAL', locked: false, full: false, inProgress: false, stem: 'MP7',
  facts: [{ kind: 'fact', label: 'Players', value: '3/5' }, { kind: 'fact', label: 'Spectators', value: '0/8' }],
  details: [{ kind: 'fact', label: 'Map', value: 'Frostfire' }],
  players: { kind: 'names', names: ['testtango01'] },
};
function lobbyAdapters(): Adapters {
  const A: Adapters = sampleAdapters();
  A.rooms = { ...A.rooms, room: () => ROOM, game: () => GAME };
  return A;
}

/**
 * LUI-19: the sample adapters with one replay whose match is stored (Triangle is Match report on the Replays card) and a
 * report reader that has read it (the Match report screen).
 */
function reportAdapters(): Adapters {
  const A: Adapters = sampleAdapters();
  const row: ReplayListRow = { id: 'a', map: 'Frostfire', stem: 'MP2', rules: 'classic', when: '2026-10-03 21:30', length: '12:34', players: 1, names: 'Alpha', started: '2026-10-03T21:30:00.000Z' };
  const data = reportDataOf({ match: { id: 'm1', map: 'MP2', startedAt: 0 }, players: [{ name: 'Alpha', side: 0 }, { name: 'Bravo', side: 1 }] });
  A.replays = { ...A.replays, view: () => ({ kind: 'ok', entries: [row] }) };
  A.matchReport = { matchOf: () => 'm1', open() {}, view: () => ({ kind: 'ok', data }) };
  return A;
}

/** Each screen of the fault and its neighbours, as the frame draws its legend (`paged`: a list taller than its pane). */
/**
 * LUI-14: the Service record over a profile that gives its view (the sample adapters hold none): read (its list taller
 * than its pane, so Page), refused (Cross and Square one action, Try again on Cross), signed out (Cross and Triangle one
 * action, Sign in on Cross). Its hints are few and short, so at 1280x720 every one is drawn: `whole`.
 */
function recordAdapters(view: unknown): Adapters {
  const A: Adapters = sampleAdapters();
  A.profile = {
    open: () => {}, record: () => view, standing: () => null, retry: () => {}, locked: () => null, follow: () => {},
    personas: () => ({ kind: 'unreadable', line: '' }), editor: () => ({ kind: 'gone' }),
  } as unknown as NonNullable<Adapters['profile']>;
  return A;
}
const RECORD_OK = { kind: 'signed-in', name: 'testtango01', rank: null, record: { kind: 'ok', clan: 'None', friends: 0, ignored: 0, ladder: 'Posted', note: null, rows: [{ label: 'SCORE:', value: '120' }] }, loadouts: { kind: 'ok', missions: [] } };
function recordScreen(view: unknown): { S: ConsoleState; A: Adapters } {
  const A = recordAdapters(view);
  // signed out, the session says so too (the record view and the session agree, as on the page)
  if ((view as { kind?: string }).kind === 'signed-out') A.session = { ...A.session, signedIn: () => false };
  const S = createState(A);
  S.screen = 'record';
  return { S, A };
}

const SCREENS: readonly { name: string; marked: boolean; paged: boolean; whole?: boolean; make(): { S: ConsoleState; A: Adapters } }[] = [
  { name: 'the briefing room, Games', marked: false, paged: false, make: () => { const A = lobbyAdapters(); const S = createState(A); S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = 0; return { S, A }; } },
  // LUI-12: the room is never paged (L2 / R2 are its card view), and on the Players tab no L2 R2 hint is drawn either.
  { name: 'the briefing room, Players', marked: false, paged: false, make: () => { const A = lobbyAdapters(); const S = createState(A); S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = ROOM.games.length; return { S, A }; } },
  // LUI-12: the Games tab on a game row, where L2 R2 name the card view they switch to (Players, then Details); the room is
  // never paged (`../../src/console/grammar` `pageList`), so no Page beside it.
  { name: 'the briefing room, a game, Details', marked: false, paged: false, make: () => { const A = lobbyAdapters(); const S = createState(A); S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = 0; S.rooms.selected = 'r1'; return { S, A }; } },
  { name: 'the briefing room, a game, Players', marked: false, paged: false, make: () => { const A = lobbyAdapters(); const S = createState(A); S.screen = 'room'; S.lb.room = 'r1'; S.lb.row = 0; S.lb.card = 'r1'; S.rooms.selected = 'r1'; return { S, A }; } },
  { name: 'Browse rooms, a launch target set', marked: false, paged: false, make: () => { const A = lobbyAdapters(); const S = createState(A); S.screen = 'rooms'; S.rooms.row = 0; S.rooms.selected = A.rooms.list()[0]!.id; return { S, A }; } },
  { name: 'Server status', marked: false, paged: false, make: () => { const A = sampleAdapters(); const S = createState(A); S.screen = 'server'; return { S, A }; } },
  { name: 'Replays', marked: false, paged: true, make: () => { const A = sampleAdapters(); const S = createState(A); S.screen = 'replays'; return { S, A }; } },
  { name: 'Replays, a stored match (LUI-19)', marked: false, paged: true, make: () => { const A = reportAdapters(); const S = createState(A); S.screen = 'replays'; return { S, A }; } },
  { name: 'Match report (LUI-19)', marked: false, paged: false, make: () => { const A = reportAdapters(); const S = createState(A); S.screen = 'report'; S.rp = { ...S.rp, match: 'm1', prow: 0 }; return { S, A }; } },
  { name: 'Settings', marked: true, paged: true, make: () => { const A = sampleAdapters(); const S = createState(A); S.screen = 'options'; S.opt = { cat: 0, row: 0, zone: 'rows' }; return { S, A }; } },
  { name: 'Service record, read', marked: false, paged: true, whole: true, make: () => recordScreen(RECORD_OK) },
  { name: 'Service record, refused', marked: false, paged: false, whole: true, make: () => recordScreen({ ...RECORD_OK, record: { kind: 'failed', words: 'Server unavailable.' } }) },
  { name: 'Service record, signed out', marked: false, paged: false, whole: true, make: () => recordScreen({ kind: 'signed-out', line: 'Sign in to see your service record.' }) },
];

describe('HINT-BAR-FIT: a hint is drawn whole or not at all, never clipped', () => {
  for (const [w, h] of [[1280, 720], [1920, 1080], [844, 390]] as const) {
    it(`${w}x${h}: no prompt shrinks or ellipsizes its word; a dropped one is not drawn; START never gives way`, () => {
      const env: MediaEnv = { w, h, pointer: 'fine' };
      expect(css(['.cx-legend .cx-prompts > li:last-child'], 'flex-shrink', env), 'the last prompt gives way').toBe('0');
      expect(css(['.cx-legend .cx-prompts > li'], 'flex-shrink', env)).toBe('0');
      expect(css(['.cx-legend .cx-prompt > .cx-label'], 'text-overflow', env), 'a word cut with an ellipsis').not.toBe('ellipsis');
      expect(css(['.cx-legend .cx-prompts > li[hidden]'], 'display', env)).toBe('none');
    });
  }
  it('1280x720: START and the chip never give way to the prompts (the bar never runs under the action)', () => {
    const env: MediaEnv = { w: 1280, h: 720, pointer: 'fine' };
    expect(css(['.cx-legend .cx-start'], 'flex-shrink', env)).toBe('0');
    expect(css(['.cx-legend .cx-chip'], 'flex-shrink', env)).toBe('0');
    expect(css(['.cx-legend .cx-prompts'], 'overflow', env)).toBe('hidden');
  });
});

describe('HINT-BAR-FIT: the rank rule, one function for the page and the model', () => {
  it('fitWhole keeps whole hints in order until the room is spent, the highest rank leaving first, the last of equals first', () => {
    expect(fitWhole([5, 5, 5], [0, 1, 3], 12, 1)).toEqual([true, true, false]);
    expect(fitWhole([5, 5, 5, 5], [0, 1, 1, 3], 12, 1)).toEqual([true, true, false, false]);
    expect(fitWhole([5, 5, 5], [0, 1, 1], 100, 1)).toEqual([true, true, true]);
    expect(fitWhole([50, 5], [0, 0], 10, 1), 'Cross and Circle never leave').toEqual([true, true]);
  });

  it('the prompts carry their ranks: Cross and Circle kept, the screen own hints, then Page, then the added Account', () => {
    // LUI-12: Settings, a screen still paged with a plain screen own hint (L1 R1 Category). Not Replays as the model builds
    // it: with no matches listed its Refresh is the empty list action on Cross, kept (`render/legend.ts` `handled`).
    const { S, A } = SCREENS.find((x) => x.name === 'Settings')!.make();
    const p = prompts(S, A, true);
    const rank = (label: string): number | undefined => p.find((x) => x.label === label)?.rank;
    expect(rank('Back')).toBe(PROMPT_RANK.keep);
    expect(rank('Category')).toBe(PROMPT_RANK.own);
    expect(rank('Page')).toBe(PROMPT_RANK.page);
    expect(rank('Account')).toBe(PROMPT_RANK.account);
    expect(PROMPT_RANK.keep).toBeLessThan(PROMPT_RANK.own);
    expect(PROMPT_RANK.own).toBeLessThan(PROMPT_RANK.page);
    expect(PROMPT_RANK.page).toBeLessThan(PROMPT_RANK.account);
    const host = document.createElement('ul');
    host.innerHTML = /<ul class="cx-prompts"[^>]*>([\s\S]*?)<\/ul>/.exec(legendHtml(S, A, true))![1]!;
    expect([...host.children].map((li) => li.getAttribute('data-rank'))).toEqual(p.map((x) => String(x.rank ?? PROMPT_RANK.keep)));
  });

  it('fitLegend measures the bar on the page and hides, whole, the hints it has no room for', () => {
    document.body.innerHTML = '<footer id="legend" class="cx-legend"><ul class="cx-prompts"><li data-rank="0"></li><li data-rank="1"></li><li data-rank="3"></li></ul></footer>';
    const box = document.querySelector<HTMLElement>('#legend .cx-prompts')!;
    const items = [...box.children] as HTMLElement[];
    [100, 50, 80].forEach((w, i) => Object.defineProperty(items[i]!, 'offsetWidth', { configurable: true, value: w }));
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 210 });
    fitLegend(document);
    expect(items.map((li) => li.hidden)).toEqual([false, false, true]);
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 400 });
    fitLegend(document);
    expect(items.map((li) => li.hidden), 'room again: every hint back').toEqual([false, false, false]);
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 0 });
    fitLegend(document);
    expect(items.map((li) => li.hidden), 'no layout: nothing is hidden').toEqual([false, false, false]);
  });
});

describe('LUI-12: the card view hint on a game row is the screen own, kept at 1280x720 ahead of Account', () => {
  const env: MediaEnv = { w: 1280, h: 720, pointer: 'fine' };
  for (const [name, hint] of [['the briefing room, a game, Details', 'Players'], ['the briefing room, a game, Players', 'Details']] as const) {
    it(`${name}: L2 R2 ${hint} carries the screen own rank and is drawn whole beside the widest START`, () => {
      const a = at(1280, 720, 0);
      const { S, A } = SCREENS.find((x) => x.name === name)!.make();
      const p = prompts(S, A, false);
      const i = p.findIndex((x) => x.k === 'L2 R2');
      expect(i, p.map((x) => `${x.k} ${x.label}`).join(', ')).toBeGreaterThanOrEqual(0);
      expect([p[i]!.label, p[i]!.rank]).toEqual([hint, PROMPT_RANK.own]);
      expect(p.some((x) => x.label === 'Page')).toBe(false);
      // The bar as drawn: the card view before the tabs, so the tabs (drawn and clickable on the screen) leave first.
      expect(p.map((x) => `${x.k} ${x.label}`)).toEqual(['cross Open this game', 'circle Back', 'square Refresh', `L2 R2 ${hint}`, 'L1 R1 Games or players', 'triangle Account']);
      const kept = fitWhole(p.map((x) => promptRem(x, env, a)), p.map((x) => x.rank ?? PROMPT_RANK.keep), itemsRoom(false, env, a), rem(need(['.cx-legend .cx-prompts'], 'column-gap', env), a));
      expect(kept[i], p.map((x, k) => `${x.label}${kept[k] ? '' : ' (dropped)'}`).join(', ')).toBe(true);
      const host = document.createElement('ul');
      host.innerHTML = /<ul class="cx-prompts"[^>]*>([\s\S]*?)<\/ul>/.exec(legendHtml(S, A, false))![1]!;
      expect(host.children[i]!.getAttribute('data-rank')).toBe(String(PROMPT_RANK.own));
    });

    it(`${name}: in a room one screen own hint short, Games or players is hidden and L2 R2 ${hint} kept`, () => {
      const a = at(1280, 720, 0);
      const { S, A } = SCREENS.find((x) => x.name === name)!.make();
      const p = prompts(S, A, false);
      const widths = p.map((x) => promptRem(x, env, a));
      const gap = rem(need(['.cx-legend .cx-prompts'], 'column-gap', env), a);
      // The room of the real render: everything but Account and one of the tabs or the card view fits, no more.
      const left = p.map((x, k) => (x.label === 'Account' || x.k === 'L1 R1' ? 0 : widths[k]!));
      const narrow = left.reduce((t, x) => t + x, 0) + (left.filter((x) => x > 0).length - 1) * gap + 0.01;   // a hair over: no rounding drops a fourth
      const kept = fitWhole(widths, p.map((x) => x.rank ?? PROMPT_RANK.keep), narrow, gap);
      const said = p.map((x, k) => `${x.k} ${x.label}${kept[k] ? '' : ' (dropped)'}`).join(', ');
      expect(kept[p.findIndex((x) => x.k === 'L2 R2')], said).toBe(true);
      expect(kept[p.findIndex((x) => x.k === 'L1 R1')], said).toBe(false);
      expect(kept[p.findIndex((x) => x.label === 'Account')], said).toBe(false);
      expect(p.filter((_, k) => kept[k]).map((x) => x.k), said).toEqual(['cross', 'circle', 'square', 'L2 R2']);
    });
  }
});

describe('HINT-BAR-FIT: at 1280x720 every drawn hint fits whole beside the widest START', () => {
  const env: MediaEnv = { w: 1280, h: 720, pointer: 'fine' };
  for (const sc of SCREENS) {
    it(`${sc.name}: the hints kept fit their room whole; Cross and Circle are kept; the dropped ones leave by rank`, () => {
      const a = at(1280, 720, 0);
      const { S, A } = sc.make();
      const p = prompts(S, A, sc.paged);
      const widths = p.map((x) => promptRem(x, env, a));
      const ranks = p.map((x) => x.rank ?? PROMPT_RANK.keep);
      const gap = rem(need(['.cx-legend .cx-prompts'], 'column-gap', env), a);
      const room = itemsRoom(sc.marked, env, a);
      const kept = fitWhole(widths, ranks, room, gap);
      const shown = widths.filter((_, i) => kept[i]);
      const used = shown.reduce((t, x) => t + x, 0) + Math.max(0, shown.length - 1) * gap;
      const say = `${sc.name}: room ${room.toFixed(2)}rem, used ${used.toFixed(2)}rem; ${p.map((x, i) => `${x.label} ${widths[i]!.toFixed(2)}${kept[i] ? '' : ' (dropped)'}`).join(', ')}`;
      expect(used, say).toBeLessThanOrEqual(room);
      p.forEach((x, i) => { if ((x.rank ?? 0) === PROMPT_RANK.keep) expect(kept[i], `${say}: ${x.label} is kept`).toBe(true); });
      const keptMax = Math.max(...ranks.filter((_, i) => kept[i]));
      const droppedMin = Math.min(...ranks.filter((_, i) => !kept[i]));
      expect(keptMax, say).toBeLessThanOrEqual(droppedMin);
      if (sc.whole) expect(kept.every(Boolean), `${say}: every hint is drawn`).toBe(true);
    });
  }
});

describe('LUI-14: the Service record hints and their ranks', () => {
  const labels = (view: unknown, paged: boolean): [string, number | undefined][] => { const { S, A } = recordScreen(view); return prompts(S, A, paged).map((p) => [p.label, p.rank]); };
  it('read: Back kept, Refresh the screen own, the added Account, then Page (each leaves by its rank, not its place)', () => {
    expect(labels(RECORD_OK, true)).toEqual([['Back', PROMPT_RANK.keep], ['Refresh', PROMPT_RANK.own], ['Account', PROMPT_RANK.account], ['Page', PROMPT_RANK.page]]);
  });
  it('refused: Try again on Cross, kept; Square the same action, so not drawn twice; Back kept; Account last', () => {
    expect(labels({ ...RECORD_OK, record: { kind: 'failed', words: 'Server unavailable.' } }, false)).toEqual([['Try again', PROMPT_RANK.keep], ['Back', PROMPT_RANK.keep], ['Account', PROMPT_RANK.account]]);
  });
  it('signed out: Sign in on Cross, kept, and Triangle not added (the same action); Back kept', () => {
    expect(labels({ kind: 'signed-out', line: 'Sign in to see your service record.' }, false)).toEqual([['Sign in', PROMPT_RANK.keep], ['Back', PROMPT_RANK.keep]]);
  });
});

/**
 * LUI-20 on HINT-BAR-FIT (the coordinator's order, 2026-12-09): the replay viewer's bar ranks every hint through the same
 * rule. Kept first to last: Cross, Circle (rank `keep`), START, L1 R1, L2 R2 (the screen's own), the D-pad seek hint
 * (`page`), L3, SELECT (`account`, the first to go). The bar is drawn focused-hint first (the seek hint or the control's
 * Cross, the launcher's convention), then Back, then the map; it drops from SELECT backwards, then L3, then the seek hint,
 * then L2 R2, L1 R1, START; Cross and Circle never. With the world focused its hints (drawn, not clickable) carry ranks
 * too, from SELECT backwards, Cross and Back kept. The handle is a fake; what the bar names is the check.
 */
type ViewerState = { menu: boolean; on: 'control' | 'seek' | 'card' | null; world: boolean };
function viewerLegend(o: ViewerState): Prompt[] {
  const A = sampleAdapters();
  const S = createState(A);
  const w: PublicWatch = {
    id: 'r1', press: () => {}, pad: () => {}, back: () => false, close: () => {}, lock: () => {}, locked: () => false,
    menuOpen: () => o.menu, mapped: () => true, worldFocused: () => o.world,
    focused: () => (o.on === null ? null : o.on === 'seek' ? { kind: 'seek', label: '10 seconds' } : { kind: 'control', label: o.on === 'card' ? 'Next round' : 'Pause' }),
  };
  A.replays = { ...A.replays, watching: () => w };
  S.overlay = 'viewer';
  return prompts(S, A);
}
const VIEWER_STATES: readonly [string, ViewerState][] = [
  ['the controls, the seek bar focused', { menu: false, on: 'seek', world: false }],
  ['the controls, a button focused', { menu: false, on: 'control', world: false }],
  ['the world focused', { menu: false, on: null, world: true }],
  ['the replay menu open', { menu: true, on: 'control', world: false }],
  ['the round card up, its first action focused', { menu: false, on: 'card', world: false }],
];
/** What `fitWhole` drops, in order, as the room shrinks a hint at a time: the labels, the first to go first. */
function dropOrder(p: readonly Prompt[]): string[] {
  const widths = p.map(() => 1);
  const ranks = p.map((x) => x.rank ?? PROMPT_RANK.keep);
  const out: string[] = [];
  for (let room = p.length; room >= 0; room--) {
    const kept = fitWhole(widths, ranks, room, 0);
    p.forEach((x, i) => { if (!kept[i] && !out.includes(x.label)) out.push(x.label); });
  }
  return out;
}

describe('LUI-20 on HINT-BAR-FIT: the replay viewer bar ranks its hints, the least needed first to go', () => {
  it('the seek bar focused: drawn seek, Back, START, L1 R1, L2 R2, L3, SELECT; dropped SELECT, L3, the seek hint, L2 R2, L1 R1, START', () => {
    const p = viewerLegend(VIEWER_STATES[0]![1]);
    expect(p.map((x) => x.k)).toEqual(['dpad-h', 'circle', 'START', 'L1 R1', 'L2 R2', 'L3', 'SELECT']);
    expect(p.map((x) => x.rank)).toEqual([PROMPT_RANK.page, PROMPT_RANK.keep, PROMPT_RANK.own, PROMPT_RANK.own, PROMPT_RANK.own, PROMPT_RANK.account, PROMPT_RANK.account]);
    const byKey = Object.fromEntries(p.map((x) => [x.k, x.label]));
    expect(dropOrder(p)).toEqual([byKey['SELECT'], byKey['L3'], byKey['dpad-h'], byKey['L2 R2'], byKey['L1 R1'], byKey['START']]);
  });

  it('a control focused, or the round card up: its Cross kept with Back; the map drops as above', () => {
    for (const st of [VIEWER_STATES[1]![1], VIEWER_STATES[4]![1]]) {
      const p = viewerLegend(st);
      expect(p.map((x) => x.k)).toEqual(['cross', 'circle', 'START', 'L1 R1', 'L2 R2', 'L3', 'SELECT']);
      expect(p.filter((x) => x.rank === PROMPT_RANK.keep).map((x) => x.k)).toEqual(['cross', 'circle']);
      expect(dropOrder(p).map((l) => p.find((x) => x.label === l)!.k)).toEqual(['SELECT', 'L3', 'L2 R2', 'L1 R1', 'START']);
    }
  });

  it('the world focused: every world hint ranked and dropped from SELECT backwards; Cross and Back never', () => {
    const p = viewerLegend(VIEWER_STATES[2]![1]);
    expect(p.map((x) => x.k)).toEqual(['cross', 'circle', 'START', 'dpad-h', 'dpad-v', 'triangle', 'square', 'SELECT']);
    expect(p.filter((x) => x.rank === PROMPT_RANK.keep).map((x) => x.k)).toEqual(['cross', 'circle']);
    expect(p.every((x) => x.rank !== undefined)).toBe(true);
    expect(dropOrder(p).map((l) => p.find((x) => x.label === l)!.k)).toEqual(['SELECT', 'square', 'triangle', 'dpad-v', 'dpad-h', 'START']);
  });

  it('the replay menu open: Cross and Back alone, both kept', () => {
    const p = viewerLegend(VIEWER_STATES[3]![1]);
    expect(p.map((x) => [x.k, x.rank])).toEqual([['cross', PROMPT_RANK.keep], ['circle', PROMPT_RANK.keep]]);
  });

  // The viewer's bar draws no START cluster, chip or marks (`legendHtml`: none under the viewer), so its prompts have the
  // whole bar less their own padding; the widest START label is the map's own START hint, measured as drawn.
  for (const [w, h] of [[1280, 720], [844, 390]] as const) {
    for (const [name, st] of VIEWER_STATES) {
      it(`${w}x${h}, ${name}: the hints kept fit whole; Cross and Back kept; the dropped leave by rank`, () => {
        const env: MediaEnv = { w, h, pointer: 'fine' };
        const a = at(w, h, 0);
        const p = viewerLegend(st);
        const widths = p.map((x) => promptRem(x, env, a));
        const ranks = p.map((x) => x.rank ?? PROMPT_RANK.keep);
        const gap = rem(need(['.cx-legend .cx-prompts'], 'column-gap', env), a);
        const pad = need(['.cx-legend .cx-prompts'], 'padding', env);
        const room = a.bar - rem(side(pad, 1), a) - rem(side(pad, 3), a);
        const kept = fitWhole(widths, ranks, room, gap);
        const shown = widths.filter((_, i) => kept[i]);
        const used = shown.reduce((t, x) => t + x, 0) + Math.max(0, shown.length - 1) * gap;
        const say = `${w}x${h} ${name}: room ${room.toFixed(2)}rem, used ${used.toFixed(2)}rem; ${p.map((x, i) => `${x.label} ${widths[i]!.toFixed(2)}${kept[i] ? '' : ' (dropped)'}`).join(', ')}`;
        console.log(say);
        expect(used, say).toBeLessThanOrEqual(room);
        p.forEach((x, i) => { if ((x.rank ?? 0) === PROMPT_RANK.keep) expect(kept[i], `${say}: ${x.label} is kept`).toBe(true); });
        if (kept.includes(false)) expect(Math.max(...ranks.filter((_, i) => kept[i])), say).toBeLessThanOrEqual(Math.min(...ranks.filter((_, i) => !kept[i])));
      });
    }
  }
});

/**
 * LUI-20 on HINT-BAR-FIT: the public replay page's own bar (`../../src/console/render/replayPublic.ts` `padBarHtml`, no
 * console behind it) carries each hint's rank as the launcher's does, so the same `fitLegend` hides it whole by rank.
 */
describe('LUI-20 on HINT-BAR-FIT: the public replay page bar fits by the same rule', () => {
  it('each item carries its rank beside its button key; fitLegend hides the lowest whole, Back never', () => {
    const p = viewerLegend(VIEWER_STATES[0]![1]);
    document.body.innerHTML = `<footer id="legend" class="cx-legend">${padBarHtml(p)}</footer>`;
    const box = document.querySelector<HTMLElement>('#legend .cx-prompts')!;
    const items = [...box.children] as HTMLElement[];
    expect(items.map((li) => [li.dataset['hint'], li.dataset['rank']])).toEqual(p.map((x) => [x.k, String(x.rank ?? PROMPT_RANK.keep)]));
    items.forEach((li) => Object.defineProperty(li, 'offsetWidth', { configurable: true, value: 100 }));
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 520 });   // five of the seven
    fitLegend(document);
    expect(items.filter((li) => li.hidden).map((li) => li.dataset['hint'])).toEqual(['L3', 'SELECT']);
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 150 });   // room for one: Back is kept whatever
    fitLegend(document);
    expect(items.filter((li) => !li.hidden).map((li) => li.dataset['hint'])).toEqual(['circle']);
    document.body.replaceChildren();
  });
});

/**
 * LUI-19: the two states the match report adds to the bar, at 1280x720 -- the Replays card with a stored match (Watch,
 * Back, Match report, Refresh, Page; no Account: Triangle is the report there) and the report screen (Back, Account).
 * Match report is a screen own hint drawn before Refresh (the real render of d2d02861cb at 1280x720 dropped it when it
 * stood after Refresh: own hints leave from the last), so the bar gives up Page, then Refresh, then Match report.
 */
describe('LUI-19: the match report hints keep their place on the bar', () => {
  const env: MediaEnv = { w: 1280, h: 720, pointer: 'fine' };
  const fit = (name: string): { p: Prompt[]; kept: boolean[] } => {
    const a = at(1280, 720, 0);
    const sc = SCREENS.find((x) => x.name === name)!;
    const { S, A } = sc.make();
    const p = prompts(S, A, sc.paged);
    const kept = fitWhole(p.map((x) => promptRem(x, env, a)), p.map((x) => x.rank ?? PROMPT_RANK.keep), itemsRoom(sc.marked, env, a), rem(need(['.cx-legend .cx-prompts'], 'column-gap', env), a));
    return { p, kept };
  };

  it('Replays with a stored match: Match report stands before Refresh; it leaves only after Page and Refresh (and no Account is drawn)', () => {
    const { p, kept } = fit('Replays, a stored match (LUI-19)');
    expect(p.map((x) => [x.label, x.rank])).toEqual([['Watch', PROMPT_RANK.keep], ['Back', PROMPT_RANK.keep], ['Match report', PROMPT_RANK.own], ['Refresh', PROMPT_RANK.own], ['Page', PROMPT_RANK.page]]);
    const on = (label: string): boolean => kept[p.findIndex((x) => x.label === label)]!;
    if (!on('Match report')) expect([on('Page'), on('Refresh')], 'Page and Refresh left before Match report').toEqual([false, false]);
    expect([on('Watch'), on('Back')]).toEqual([true, true]);
  });

  it('1280x720, a room one hint short: Refresh is the own hint that leaves, Match report stays', () => {
    const env1 = { w: 1280, h: 720, pointer: 'fine' as const };
    const a = at(1280, 720, 0);
    const sc = SCREENS.find((x) => x.name === 'Replays, a stored match (LUI-19)')!;
    const { S, A } = sc.make();
    const p = prompts(S, A, false);
    const widths = p.map((x) => promptRem(x, env1, a));
    const gap = rem(need(['.cx-legend .cx-prompts'], 'column-gap', env1), a);
    const whole = widths.reduce((t, x) => t + x, 0) + (widths.length - 1) * gap;
    const kept = fitWhole(widths, p.map((x) => x.rank ?? PROMPT_RANK.keep), whole - 0.1, gap);
    expect(p.map((x, i) => [x.label, kept[i]])).toEqual([['Watch', true], ['Back', true], ['Match report', true], ['Refresh', false]]);
  });

  it('the Match report screen: Back kept, the added Account the first to leave', () => {
    const { p, kept } = fit('Match report (LUI-19)');
    expect(p.map((x) => [x.label, x.rank])).toEqual([['Back', PROMPT_RANK.keep], ['Account', PROMPT_RANK.account]]);
    expect(kept[0]).toBe(true);
  });
});
