// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { liveReplays } from '../../src/console/adapters/replays';
import { REPLAY_PLAYERS_CHARS, replaysHtml, type ReplayListRow } from '../../src/console/render/replays';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters, type ReplaysView } from '../../src/console/state';
import { replaysOf } from '../../src/modern/replays/data';
import { fakeSession } from '../modern/lobbies/fixtures';

/**
 * LUI-7 (docs/plans/2026-12-09-launcher-submenus.md, "Replays list"; the owner on the replay UI: "approved", with "give
 * it another polish pass"): the Replays screen on LUI-0 Browse template -- the screen called Replays, a row per recorded
 * match (the map still, the map, the rules, the rounds, when and how long, the result with the score, the players), the
 * focused match card (the still as its hero, the facts, the rounds as a strip by side, the result in the Replays section
 * words) and its one action, Watch. Match report waits for LUI-19; Share is not offered (Square refreshes this list).
 * Nothing the data lacks is drawn: no K / D, no strip without a result, no side for an account the listing does not name.
 * A browser adaptation: the launcher look, nothing of the game.
 */

const ROW = (id: string, extra: Partial<ReplayListRow> = {}): ReplayListRow => ({
  id, map: 'Frostfire', stem: 'MP2', rules: 'classic', when: '2026-10-03 21:30', length: '12:34', players: 2, names: 'Alpha, Bravo', ...extra,
});
/** A match the record holds a result for, the listing naming no side for the signed-in account. */
const NO_SIDE: Partial<ReplayListRow> = {
  wins: { seal: 4, terrorist: 2 }, rounds: 7, end: 'match-over',
  result: "SEALs won · SEALs 4 – 2 Terrorists · Match over",
};
/** The same match, the signed-in account on the SEALs side. */
const WON: Partial<ReplayListRow> = { ...NO_SIDE, side: 'seal' };

function draw(view: ReplaysView, o: { row?: number; disc?: 'ready' | 'empty' } = {}): HTMLElement {
  const A: Adapters = sampleAdapters();
  A.replays = { ...A.replays, view: () => view };
  A.disc = { ...A.disc, state: () => o.disc ?? 'ready' };
  const S = createState(A);
  S.screen = 'replays';
  S.rp.row = o.row ?? 0;
  const box = document.createElement('div');
  box.innerHTML = replaysHtml(S, A);
  return box;
}
const ok = (...entries: ReplayListRow[]): ReplaysView => ({ kind: 'ok', entries });
const subs = (r: Element): string[] => [...r.querySelectorAll('.cx-browse__text > .cx-tv-sub')].map((x) => x.textContent!);

describe("LUI-7: the screen is called Replays, on the Browse template", () => {
  it("the title and the section say Replays; the list and the card are the template", () => {
    const box = draw(ok(ROW('a')));
    expect(box.querySelector('h1.cx-title')!.textContent).toBe('Replays');
    expect(box.querySelector('section')!.getAttribute('aria-label')).toBe('Replays');
    expect(box.querySelector('.cx-back')!.textContent).toBe('Profile');
    const t = box.querySelector('.cx-screen__body > .cx-browse')!;
    expect(t).not.toBeNull();
    expect([...t.children].map((c) => c.className)).toEqual(['cx-browse__main', 'cx-browse__card']);
    expect(box.querySelector('.cx-rooms, .cx-room, .cx-drawer')).toBeNull();
  });

  it("each row keeps its act, index and focus key; the focused one wears the one gold focus", () => {
    const box = draw(ok(ROW('a'), ROW('b')), { row: 1 });
    const rows = [...box.querySelectorAll<HTMLElement>('.cx-browse__list > .cx-browse__row')];
    expect(rows.map((r) => [r.dataset['act'], r.dataset['i'], r.dataset['fk']])).toEqual([['replay', '0', 'replay-a'], ['replay', '1', 'replay-b']]);
    expect(rows.map((r) => r.classList.contains('is-focused'))).toEqual([false, true]);
    expect(rows.every((r) => r.classList.contains('cx-focus-gold'))).toBe(true);
  });

  it("the foot keeps the tally", () => {
    const box = draw({ kind: 'ok', entries: [ROW('a'), ROW('b')], more: { kind: 'idle' } });
    expect(box.querySelector('.cx-browse__foot')!.textContent).toBe("2 loaded · newest first");
  });
});

describe("LUI-7: a row", () => {
  it("the still, the map, a line of rules and rounds, a line of length and date, and the players at the right", () => {
    const r = draw(ok(ROW('a', WON))).querySelector<HTMLElement>('.cx-browse__row')!;
    expect(r.querySelector('.cx-browse__still img')!.getAttribute('src')).toBe('/api/maps/MP2/still.png');
    expect(r.querySelector('.cx-tv-name')!.textContent).toBe('Frostfire');
    expect(subs(r)).toEqual(["classic · 7 rounds", "12:34 · 2026-10-03"]);
    const figs = [...r.querySelectorAll<HTMLElement>('.cx-browse__fig')];
    expect(figs.map((f) => f.querySelector('.cx-tv-fig')!.textContent)).toEqual(['WON 4-2', '2']);
    expect(figs[0]!.classList.contains('is-good')).toBe(true);
    expect(figs[1]!.querySelector('.cx-tv-cap')!.textContent).toBe('Players');
  });

  it("a loss is said LOST with your rounds first, a draw DRAW; a cut-short match or an unnamed side gives the score SEALs first, its caption in words", () => {
    const fig = (extra: Partial<ReplayListRow>): [string, string | null, string] => {
      const f = draw(ok(ROW('a', extra))).querySelector<HTMLElement>('.cx-browse__fig')!;
      return [f.querySelector('.cx-tv-fig')!.textContent!, f.querySelector('.cx-tv-cap')?.textContent ?? null, f.className];
    };
    expect(fig({ ...WON, side: 'terrorist' })).toEqual(['LOST 2-4', null, 'cx-browse__fig is-bad']);
    expect(fig({ ...WON, wins: { seal: 3, terrorist: 3 } })).toEqual(['DRAW 3-3', null, 'cx-browse__fig']);
    expect(fig({ ...WON, end: 'cut-short' })).toEqual(['4-2', 'Cut short', 'cx-browse__fig']);
    expect(fig(NO_SIDE)).toEqual(['4-2', 'SEALs won', 'cx-browse__fig']);
    expect(fig({ ...NO_SIDE, wins: { seal: 1, terrorist: 5 } })).toEqual(['1-5', 'Terrorists won', 'cx-browse__fig']);
    expect(fig({ ...NO_SIDE, wins: { seal: 2, terrorist: 2 } })).toEqual(['2-2', 'Draw', 'cx-browse__fig']);
  });

  it("nothing the data lacks: no result, no result figure and no rounds; never a K / D", () => {
    const r = draw(ok(ROW('a'))).querySelector<HTMLElement>('.cx-browse__row')!;
    expect(subs(r)).toEqual(['classic', "12:34 · 2026-10-03"]);
    expect([...r.querySelectorAll('.cx-browse__fig .cx-tv-cap')].map((c) => c.textContent)).toEqual(['Players']);
    expect(draw(ok(ROW('a', WON))).textContent).not.toMatch(/K \/ D|Kills|Deaths/);
  });

  it("one round is one round", () => {
    const r = draw(ok(ROW('a', { ...WON, rounds: 1, wins: { seal: 1, terrorist: 0 } }))).querySelector<HTMLElement>('.cx-browse__row')!;
    expect(subs(r)[0]).toBe("classic · 1 round");
  });

  it("reads aloud as the replay, its rules, when, how long, its players and its result in the section words", () => {
    const r = draw(ok(ROW('a', WON))).querySelector<HTMLElement>('.cx-browse__row')!;
    expect(r.getAttribute('aria-label')).toBe(`Replay on Frostfire, classic, recorded 2026-10-03 21:30 UTC, 12:34, 2 players, ${WON.result}`);
    expect(draw(ok(ROW('a'))).querySelector('.cx-browse__row')!.getAttribute('aria-label')).toBe('Replay on Frostfire, classic, recorded 2026-10-03 21:30 UTC, 12:34, 2 players');
  });
});

describe("LUI-7: the card", () => {
  const card = (r: ReplayListRow, disc: 'ready' | 'empty' = 'ready'): HTMLElement => draw(ok(r), { disc }).querySelector<HTMLElement>('.cx-browse__card')!;

  it("the still as its hero, the rules and rounds over the map name", () => {
    const c = card(ROW('a', WON));
    expect(c.getAttribute('aria-label')).toBe('Replay Frostfire');
    expect(c.querySelector('.cx-browse__hero > img')!.getAttribute('src')).toBe('/api/maps/MP2/still.png');
    expect(c.querySelector('.cx-browse__hero > img')!.getAttribute('data-map-still')).toBe('MP2');
    expect(c.querySelector('h2.cx-tv-hero')!.textContent).toBe('Frostfire');
    expect(c.querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe("classic · 7 rounds");
  });

  it("the facts: when and how long, the players, and your side with how it went", () => {
    const c = card(ROW('a', WON));
    const dts = [...c.querySelectorAll('.cx-browse__facts > dt')].map((d) => d.textContent);
    const dds = [...c.querySelectorAll('.cx-browse__facts > dd')].map((d) => d.textContent);
    expect(dts).toEqual(['Recorded', 'Players', 'You']);
    expect(dds).toEqual(['2026-10-03 21:30 UTC, 12:34 long', 'Alpha, Bravo', 'SEALs, won']);
    expect([...card(ROW('a', { ...WON, side: 'terrorist' })).querySelectorAll('.cx-browse__facts > dd')].map((d) => d.textContent)[2]).toBe('Terrorists, lost');
    expect([...card(ROW('a', { ...WON, end: 'cut-short' })).querySelectorAll('.cx-browse__facts > dd')].map((d) => d.textContent)[2]).toBe('SEALs');
  });

  it("the rounds as a strip by side, said in words; the result line in the section words, its end kept", () => {
    const c = card(ROW('a', WON));
    const strip = c.querySelector<HTMLElement>('.cx-replays__result .cx-replays__strip')!;
    expect(strip.getAttribute('role')).toBe('img');
    expect(strip.getAttribute('aria-label')).toBe('Rounds by side: SEALs won 4, Terrorists won 2, 1 with no winner');
    expect([...strip.querySelectorAll<HTMLElement>('.cx-replays__round')].map((x) => x.dataset['side'])).toEqual(['seal', 'seal', 'seal', 'seal', 'terrorist', 'terrorist', 'none']);
    const words = c.querySelector<HTMLElement>('.cx-replays__result [data-field="result"]')!;
    expect(words.textContent).toBe(WON.result);
    expect(words.dataset['end']).toBe('match-over');
  });

  it("one action, Watch with Cross for the row; without the disc it says so, muted; no Match report and no Share yet", () => {
    const acts = [...card(ROW('a', WON)).querySelectorAll<HTMLElement>('.cx-browse__action')];
    expect(acts.map((a) => a.textContent)).toEqual(['Watch']);
    expect(acts[0]!.querySelector('.cx-btn--cross')).not.toBeNull();
    expect([acts[0]!.dataset['act'], acts[0]!.dataset['i']]).toEqual(['replay', '0']);
    const locked = [...card(ROW('a', WON), 'empty').querySelectorAll<HTMLElement>('.cx-browse__action')];
    expect(locked.map((a) => a.textContent)).toEqual(['Needs disc to watch']);
    expect(locked[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(card(ROW('a', WON)).textContent).not.toMatch(/Match report|Share/);
  });

  it("nothing the data lacks: no result, no strip and no result line; no side named, no You", () => {
    const c = card(ROW('a'));
    expect(c.querySelector('.cx-replays__result')).toBeNull();
    expect(c.querySelector('[data-field="result"]')).toBeNull();
    expect([...c.querySelectorAll('.cx-browse__facts > dt')].map((d) => d.textContent)).toEqual(['Recorded', 'Players']);
    expect(c.querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe('classic');
    expect([...card(ROW('a', NO_SIDE)).querySelectorAll('.cx-browse__facts > dt')].map((d) => d.textContent)).toEqual(['Recorded', 'Players']);
  });

  it("a result with no score (a hand-built row): the line alone, no strip", () => {
    const c = card(ROW('a', { result: "SEALs 0 – 0 Terrorists · Cut short", end: 'cut-short' }));
    expect(c.querySelector('.cx-replays__strip')).toBeNull();
    expect(c.querySelector('[data-field="result"]')!.textContent).toBe("SEALs 0 – 0 Terrorists · Cut short");
  });

  it("escapes what the server sends", () => {
    const c = card(ROW('a', { names: '<b>x</b>', rules: '<i>r</i>' }));
    expect(c.querySelector('b, i')).toBeNull();
    expect(c.textContent).toContain('<b>x</b>');
  });
});

describe("LUI-7 (the coordinator clip 2): the viewer own name is always in the Players fact, a long list ends in +N more", () => {
  const roster = (n: number): string[] => [...Array.from({ length: n - 1 }, (_, i) => `Player${String(i + 1).padStart(2, '0')}`), 'Me'];
  const players = (r: ReplayListRow): string => {
    const box = draw(ok(r));
    const dts = [...box.querySelectorAll('.cx-browse__card .cx-browse__facts > dt')].map((d) => d.textContent);
    return box.querySelectorAll('.cx-browse__card .cx-browse__facts > dd')[dts.indexOf('Players')]!.textContent!;
  };

  for (const n of [8, 16]) {
    it(`${n} players, the account last in the listing: its name first, marked as you; the rest cut to +N more within the budget`, () => {
      const names = roster(n);
      const v = players(ROW('a', { players: n, names: names.join(', '), roster: names, me: 'Me' }));
      expect(v.startsWith('Me (you), ')).toBe(true);
      const m = /, \+(\d+) more$/.exec(v);
      expect(m, v).not.toBeNull();
      const shown = v.slice(0, m!.index).split(', ');
      expect(shown.length + Number(m![1])).toBe(n);
      expect(shown.slice(1)).toEqual(names.slice(0, shown.length - 1));
      expect(v.length).toBeLessThanOrEqual(REPLAY_PLAYERS_CHARS);
    });
  }

  it("a short list is drawn whole, the account first; with no account among them, the listing order and no mark", () => {
    expect(players(ROW('a', { names: 'Alpha, Me', roster: ['Alpha', 'Me'], me: 'Me' }))).toBe('Me (you), Alpha');
    expect(players(ROW('a', { names: 'Alpha, Bravo', roster: ['Alpha', 'Bravo'] }))).toBe('Alpha, Bravo');
    expect(players(ROW('a'))).toBe('Alpha, Bravo');
  });

  it("the row still reads aloud the full time; the card keeps it under Recorded", () => {
    const box = draw(ok(ROW('a')));
    expect(box.querySelector('.cx-browse__row')!.getAttribute('aria-label')).toContain('recorded 2026-10-03 21:30 UTC');
    expect(box.querySelector('.cx-browse__facts > dd')!.textContent).toBe('2026-10-03 21:30 UTC, 12:34 long');
  });
});

describe("LUI-7: WON, LOST and DRAW drawn from fixture rows (a finished match the local renders could not reach)", () => {
  const CASES: [string, Partial<ReplayListRow>, string, string | null, string][] = [
    ['won', { ...WON }, 'WON 4-2', 'is-good', 'SEALs, won'],
    ['lost', { ...WON, side: 'terrorist' }, 'LOST 2-4', 'is-bad', 'Terrorists, lost'],
    ['draw', { ...WON, wins: { seal: 3, terrorist: 3 }, rounds: 6 }, 'DRAW 3-3', null, 'SEALs, draw'],
  ];
  for (const [name, extra, figure, tone, you] of CASES) {
    it(`${name}: the row figure and the card You fact`, () => {
      const box = draw(ok(ROW('a', extra)));
      const fig = box.querySelector<HTMLElement>('.cx-browse__row .cx-browse__fig')!;
      expect(fig.querySelector('.cx-tv-fig')!.textContent).toBe(figure);
      expect([fig.classList.contains('is-good'), fig.classList.contains('is-bad')]).toEqual([tone === 'is-good', tone === 'is-bad']);
      const dts = [...box.querySelectorAll('.cx-browse__card .cx-browse__facts > dt')].map((d) => d.textContent);
      expect(box.querySelectorAll('.cx-browse__card .cx-browse__facts > dd')[dts.indexOf('You')]!.textContent).toBe(you);
    });
  }
});

describe("LUI-7: the list end and the status", () => {
  it("the More line stands after the rows, inside the list", () => {
    const list = draw({ kind: 'ok', entries: [ROW('a')], more: { kind: 'idle' } }).querySelector('.cx-browse__list')!;
    const last = list.lastElementChild as HTMLElement;
    expect(last.dataset['more']).toBe('idle');
    expect(last.dataset['act']).toBe('replays-more');
  });

  it("no rows: the status row alone in the list, no card, no default block", () => {
    const box = draw({ kind: 'signed-out' });
    const list = box.querySelector('.cx-browse__list')!;
    expect([...list.children].map((c) => (c as HTMLElement).dataset['fk'])).toEqual(['replay-status']);
    expect(box.querySelector('.cx-browse__card')).toBeNull();
    expect(box.querySelector('.cx-state')).toBeNull();
  });
});

describe("LUI-7: the adapter hands the row what the record holds: the score, the rounds and your side", () => {
  const entry = (id: string, extra: Record<string, unknown>) => ({
    id, room: 'MP2/classic', map: 'MP2', rules: 'classic', startedAt: '2026-11-25T10:00:00.000Z', seconds: 60,
    players: [{ name: 'Me', team: 'terrorist' }, { name: 'Alpha', team: 'seal' }], ...extra,
  });
  const rowsOf = async (list: Record<string, unknown>[]): Promise<ReplayListRow[]> => {
    const r = liveReplays(() => undefined, { session: fakeSession('signed-in'), source: { list: async () => replaysOf({ replays: list }) } });
    await vi.waitFor(() => expect(r.view().kind).toBe('ok'));
    const v = r.view();
    r.dispose();
    return (v.kind === 'ok' ? v.entries : []) as ReplayListRow[];
  };

  it("a result: the rounds each side won, the rounds played, and the side the listing names for the signed-in account", async () => {
    const result = { round: 5, winner: 'terrorist', wins: { seal: 2, terrorist: 3 }, matchOver: true };
    const [r] = await rowsOf([entry('00000000000000a1', { result })]);
    expect([r!.wins, r!.rounds, r!.side]).toEqual([{ seal: 2, terrorist: 3 }, 5, 'terrorist']);
    expect([r!.roster, r!.me]).toEqual([['Me', 'Alpha'], 'Me']);
  });

  it("no result: none of them; an account the listing does not name, or a side it does not know: no side", async () => {
    const [bare] = await rowsOf([entry('00000000000000a1', {})]);
    expect([bare!.wins, bare!.rounds, bare!.side]).toEqual([undefined, undefined, 'terrorist']);
    const [other] = await rowsOf([entry('00000000000000a2', { players: [{ name: 'Alpha', team: 'seal' }] })]);
    expect(other!.side).toBeUndefined();
    expect([other!.roster, other!.me]).toEqual([['Alpha'], undefined]);
    const [odd] = await rowsOf([entry('00000000000000a3', { players: [{ name: 'Me', team: 'seals' }] })]);
    expect(odd!.side).toBeUndefined();
  });
});
