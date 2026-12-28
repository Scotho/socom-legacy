// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MATCH_REPORT_JOIN_MS_ADAPTATION, MATCH_REPORT_MATCHES_LIMIT_ADAPTATION, liveMatchReport, reportDataOf, type ReportFetch,
} from '../../src/console/adapters/matchReport';
import { handledKeys } from '../../src/console/grammar';
import { decodeLauncherPath, encodeLauncherPath, launcherBackLabel, launcherPageKey, launcherParentKey, launcherPathSamples } from '../../src/console/routes';
import { prompts } from '../../src/console/render/legend';
import { REPORT_DESC, reportHtml, reportPlayers, type MatchReportAdapter, type MatchReportData, type MatchReportView } from '../../src/console/render/report';
import { replaysHtml, type ReplayListRow } from '../../src/console/render/replays';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters, type ReplayWatch } from '../../src/console/state';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { matchTitle, type MatchPageData } from '../../src/matchPage';
import { fakeSession } from '../modern/lobbies/fixtures';
import { here } from './cascade';
import { mountShell } from './shell';

/**
 * LUI-19 (docs/plans/2026-12-09-launcher-submenus.md, "Match report"; the owner: "approved on match report"), scoped
 * for tonight to its Summary: from what central already serves for a finished match (`/api/stats/match/<id>`, the match
 * page's route) -- the map, the rules, when, the room name cut at its "$~" as `drawnGameName` does, the score and the
 * winner, the teams, and each player line with the figures the stored match has. Opened from the Replays card by
 * Triangle, offered only where the replay is joined to a stored match (the signed-in account's own matches,
 * `/api/stats/player/<name>/matches`, by the map and a start within central's own join tolerance). A browser
 * adaptation: the launcher look, nothing of the game.
 */

const MATCH_ID = 'game/MP2/7-3-1764756600000';

/** A stored match as the route serves it (the fields the report reads, and some it does not). */
const RAW = {
  match: {
    id: MATCH_ID, map: 'MP2', mapName: 'Frostfire', mode: 'Demolition', settings: { lobbyName: 'Friday night$~x9f' },
    startedAt: Date.UTC(2026, 9, 3, 21, 30), endedAt: Date.UTC(2026, 9, 3, 21, 42, 34), ended: 'complete', counted: true,
    reason: null, replay: null, assistsTracked: true, live: false, region: 'us-central',
  },
  players: [
    { name: 'Bravo', bot: false, side: 1, kills: 3, deaths: 5, headShots: 1, hits: 20, shots: 80, score: 30, assists: 1, suicides: 0, teamKills: 0 },
    { name: 'Alpha', bot: false, side: 0, kills: 7, deaths: 2, headShots: 4, hits: 41, shots: 100, score: 70, assists: 2, suicides: 0, teamKills: 0 },
    { name: 'Charlie', bot: true, side: 0, kills: 1, deaths: 4, headShots: 0, hits: 0, shots: 0, score: 10, assists: 0, suicides: 1, teamKills: 0 },
  ],
  rounds: [
    { round: 1, winner: 0, reason: 'elimination', ms: 1 }, { round: 2, winner: 1, reason: 'detonated', ms: 1 },
    { round: 3, winner: 0, reason: 'elimination', ms: 1 }, { round: 4, winner: 0, reason: 'timeout', ms: 1 },
    { round: 5, winner: 1, reason: 'elimination', ms: 1 }, { round: 6, winner: 0, reason: 'defused', ms: 1 },
  ],
  events: [],
  awards: {},
};
const DATA: MatchReportData = reportDataOf(RAW);

/** A report adapter that answers `view` from a fixed table and joins every row whose stem is MP2. */
function fakeReport(view: MatchReportView = { kind: 'ok', data: DATA }): MatchReportAdapter & { opened: string[] } {
  const opened: string[] = [];
  return {
    opened,
    matchOf: (row) => (row.stem === 'MP2' ? MATCH_ID : null),
    open(id) { opened.push(id); },
    view: () => view,
  };
}

function drawReport(view: MatchReportView, prow = 0): HTMLElement {
  const A: Adapters = { ...sampleAdapters(), matchReport: fakeReport(view) };
  const S = createState(A);
  S.screen = 'report';
  S.rp = { ...S.rp, match: MATCH_ID, prow };
  const box = document.createElement('div');
  box.innerHTML = reportHtml(S, A);
  return box;
}

const facts = (box: HTMLElement): [string, string][] => {
  const dts = [...box.querySelectorAll('.cx-browse__card .cx-browse__facts > dt')].map((d) => d.textContent!);
  const dds = [...box.querySelectorAll('.cx-browse__card .cx-browse__facts > dd')].map((d) => d.textContent!);
  return dts.map((t, i) => [t, dds[i]!]);
};

describe("LUI-19: the stored match read as the route serves it", () => {
  it("reads the fields the report draws and nothing more", () => {
    expect(DATA.id).toBe(MATCH_ID);
    expect([DATA.map, DATA.mapName, DATA.mode, DATA.counted, DATA.room, DATA.respawn, DATA.assistsTracked]).toEqual(['MP2', 'Frostfire', 'Demolition', true, 'Friday night$~x9f', false, true]);
    expect(DATA.rounds.map((r) => r.winner)).toEqual([0, 1, 0, 0, 1, 0]);
    expect(DATA.players.map((p) => p.name)).toEqual(['Bravo', 'Alpha', 'Charlie']);
  });

  it("refuses an answer that is not a match", () => {
    expect(() => reportDataOf({})).toThrow();
    expect(() => reportDataOf({ match: { id: 7 }, players: [] })).toThrow();
    expect(() => reportDataOf({ match: { id: 'x', startedAt: 1 }, players: [{ kills: 1 }] })).toThrow();
  });

  it("a side it does not know is no side; a figure is kept as central stores it, signed; an absent one is 0", () => {
    // central stores a seat as signed whole numbers (`packages/central/src/stats/matchRecords.ts` `countsOf`, the round
    // part: `int`); assists alone as a count (`assistsDamageOf`). The review of 437b7f9e4d: a score of -3 was drawn 0.
    const d = reportDataOf({ match: { id: 'x', startedAt: 1 }, players: [{ name: 'A', side: 7, kills: 4, score: -3 }] });
    expect(d.players[0]).toMatchObject({ side: null, kills: 4, score: -3, deaths: 0, assists: 0, bot: false });
    expect([d.rounds, d.room, d.map, d.live]).toEqual([[], null, null, false]);
  });

  it("a figure that is not a whole number, or past a safe integer, refuses the answer; a negative assists count too", () => {
    const one = (p: Record<string, unknown>) => () => reportDataOf({ match: { id: 'x', startedAt: 1 }, players: [{ name: 'A', ...p }] });
    expect(one({ deaths: 'x' })).toThrow();
    expect(one({ score: 1.5 })).toThrow();
    expect(one({ kills: 2 ** 60 })).toThrow();
    expect(one({ assists: -1 })).toThrow();
    expect(one({ score: -12, kills: -1 })).not.toThrow();
  });
});

describe("LUI-19: the Summary", () => {
  it('keeps the Christmas credit and a ranked classic outcome in the report', () => {
    const data = reportDataOf({ ...RAW, match: { ...RAW.match, map: 'MP72', mapName: 'Crossroads',
      variant: 'xmas', counted: true, reason: null } });
    const box = drawReport({ kind: 'ok', data });
    expect(box.querySelector('h2.cx-tv-hero')!.textContent).toBe('Frostroads');
    expect(facts(box)[0]![1]).toContain('Ranked');
  });

  it("the screen is called Match report, under Replays, on the Browse template", () => {
    const box = drawReport({ kind: 'ok', data: DATA });
    expect(box.querySelector('section')!.getAttribute('aria-label')).toBe('Match report');
    expect(box.querySelector('section')!.getAttribute('data-key')).toBe('report');
    expect(box.querySelector('h1.cx-title')!.textContent).toBe('Match report');
    expect(box.querySelector('.cx-back')!.textContent).toBe('Replays');
    expect(box.querySelector('.cx-screenhead__desc')!.textContent).toBe(REPORT_DESC);
    expect(box.querySelector('.cx-screen__body > .cx-browse')).not.toBeNull();
  });

  it("the card: the map still as its hero, the score and the winner over the map name", () => {
    const c = drawReport({ kind: 'ok', data: DATA }).querySelector<HTMLElement>('.cx-browse__card')!;
    expect(c.querySelector('.cx-browse__hero > img')!.getAttribute('src')).toBe('/api/maps/MP2/still.png');
    expect(c.querySelector('h2.cx-tv-hero')!.textContent).toBe('Frostfire');
    expect(c.querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe('SEALs win 4-2');
  });

  it("the facts: the rules, the room name cut at its separator, when and how long, the teams", () => {
    expect(facts(drawReport({ kind: 'ok', data: DATA }))).toEqual([
      ['Rules', 'Demolition · Ranked · 6 rounds'],
      ['Room', 'Friday night'],
      ['Played', '2026-10-03 21:30 UTC, 12:34 long'],
      ['Players', 'SEALs 2, Terrorists 1'],
    ]);
  });

  it("a draw says Draw; a respawn match scores by the sides points; no room, no Room fact", () => {
    const draw = { ...DATA, rounds: [{ winner: 0 as const }, { winner: 1 as const }] };
    expect(drawReport({ kind: 'ok', data: draw }).querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe('Draw 1-1');
    const respawn = { ...DATA, respawn: true, room: null };
    const box = drawReport({ kind: 'ok', data: respawn });
    expect(box.querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe('SEALs win 80-30');
    expect(facts(box).map(([k]) => k)).toEqual(['Rules', 'Played', 'Players']);
    expect(facts(box)[0]![1]).toBe('Demolition · Ranked');
  });

  it("a player line each: by side, SEALs first, the best score first; kills, deaths, score and assists marked Ours", () => {
    const box = drawReport({ kind: 'ok', data: DATA });
    const rows = [...box.querySelectorAll<HTMLElement>('.cx-browse__list > .cx-browse__row')];
    expect(rows.map((r) => r.querySelector('.cx-tv-name')!.textContent)).toEqual(['Alpha', 'Charlie', 'Bravo']);
    const lines = (r: Element): string[] => [...r.querySelectorAll('.cx-browse__text > .cx-tv-sub')].map((x) => x.textContent!);
    expect(rows.map(lines)).toEqual([['SEALs', '4 head shots · 41% hit'], ['SEALs · Bot'], ['Terrorists', '1 head shot · 25% hit']]);
    const figs = [...rows[0]!.querySelectorAll<HTMLElement>('.cx-browse__fig')];
    expect(figs.map((f) => [f.querySelector('.cx-tv-cap')!.textContent, f.querySelector('.cx-tv-fig')!.textContent])).toEqual([['Kills', '7'], ['Deaths', '2'], ['Score', '70'], ['Assists', '2']]);
    expect(figs[3]!.querySelector('.cx-ours')).not.toBeNull();
    expect(figs.slice(0, 3).some((f) => f.querySelector('.cx-ours'))).toBe(false);
    expect(rows.map((r) => r.dataset['fk'])).toEqual(['report-0', 'report-1', 'report-2']);
    expect(rows.map((r) => r.classList.contains('is-focused'))).toEqual([true, false, false]);
  });

  it("assists not tracked: no Assists figure", () => {
    const box = drawReport({ kind: 'ok', data: { ...DATA, assistsTracked: false } });
    expect([...box.querySelectorAll('.cx-browse__row .cx-tv-cap')].map((c) => c.textContent)).not.toContain('Assists');
  });

  it("the focus follows the row the pad stands on", () => {
    const rows = [...drawReport({ kind: 'ok', data: DATA }, 2).querySelectorAll('.cx-browse__row')];
    expect(rows.map((r) => r.classList.contains('is-focused'))).toEqual([false, false, true]);
  });

  it("escapes every player, room and map string", () => {
    const evil = {
      ...DATA, room: '<b>room</b>', mode: '<i>m</i>', mapName: '<u>x</u>', map: null,
      players: [{ ...DATA.players[0]!, name: '<img src=x onerror=1>' }],
    };
    const box = drawReport({ kind: 'ok', data: evil });
    expect(box.querySelector('b, i, u, img[src="x"]')).toBeNull();
    expect(box.textContent).toContain('<b>room</b>');
    expect(box.textContent).toContain('<img src=x onerror=1>');
  });

  it("reading, gone and failed are the one block, in plain words", () => {
    const words = (v: MatchReportView): string => drawReport(v).querySelector('.cx-state')!.textContent!;
    expect(words({ kind: 'loading' })).toContain('Reading the match');
    expect(words({ kind: 'missing' })).toContain('This match is no longer kept');
    expect(words({ kind: 'failed' })).toContain('The match could not be read');
    expect(drawReport({ kind: 'failed' }).querySelector('.cx-browse__card')).toBeNull();
  });
});

describe("LUI-19: the Replays card offers Match report only where the match is stored", () => {
  const ROW = (id: string, stem: string): ReplayListRow => ({
    id, map: 'Frostfire', stem, rules: 'classic', when: '2026-10-03 21:30', length: '12:34', players: 2, names: 'Alpha, Bravo', started: '2026-10-03T21:30:00.000Z',
  });
  const card = (stem: string, report = true): HTMLElement => {
    const A: Adapters = { ...sampleAdapters(), ...(report ? { matchReport: fakeReport() } : {}) };
    A.replays = { ...A.replays, view: () => ({ kind: 'ok', entries: [ROW('a', stem)] }) };
    const S = createState(A);
    S.screen = 'replays';
    const box = document.createElement('div');
    box.innerHTML = replaysHtml(S, A);
    return box.querySelector<HTMLElement>('.cx-browse__card')!;
  };

  it("a stored match: Match report with Triangle, after Watch", () => {
    const acts = [...card('MP2').querySelectorAll<HTMLElement>('.cx-browse__action')];
    expect(acts.map((a) => a.textContent)).toEqual(['Watch', 'Match report']);
    expect(acts[1]!.querySelector('.cx-btn--triangle')).not.toBeNull();
    expect([acts[1]!.dataset['act'], acts[1]!.dataset['i']]).toEqual(['replay-report', '0']);
  });

  it("no stored match, or no report reader: Watch alone", () => {
    expect([...card('MP9').querySelectorAll('.cx-browse__action')].map((a) => a.textContent)).toEqual(['Watch']);
    expect([...card('MP2', false).querySelectorAll('.cx-browse__action')].map((a) => a.textContent)).toEqual(['Watch']);
  });
});

/** A fetch that answers each URL from a table (a missing URL is a 404), and records what it was asked. */
function fakeFetch(table: Record<string, unknown>): ReportFetch & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const body = table[url];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body };
  }) as ReportFetch & { calls: string[] };
  f.calls = calls;
  return f;
}
const MATCHES_URL = `/api/stats/player/Me/matches?limit=${MATCH_REPORT_MATCHES_LIMIT_ADAPTATION}`;
const header = (id: string, map: string, at: number) => ({ match: { id, map, startedAt: at }, player: {} });
async function settle(): Promise<void> { for (let i = 0; i < 12; i++) await Promise.resolve(); }

describe("LUI-19: the adapter joins a replay to its stored match", () => {
  const START = Date.UTC(2026, 9, 3, 21, 30);
  const row = { stem: 'MP2', started: new Date(START).toISOString() };

  it("by the map and a start within central own join tolerance, from the account own matches, read once", async () => {
    const f = fakeFetch({ [MATCHES_URL]: { matches: [header('m1', 'MP2', START + 3_000), header('m2', 'MP4', START)] } });
    const r = liveMatchReport(() => undefined, { session: fakeSession('signed-in'), fetch: f });
    expect(r.matchOf(row)).toBeNull();                                  // not read yet: asked now
    await settle();
    expect(r.matchOf(row)).toBe('m1');
    expect(r.matchOf({ stem: 'MP4', started: row.started })).toBe('m2');
    expect(r.matchOf({ stem: 'MP2', started: new Date(START + MATCH_REPORT_JOIN_MS_ADAPTATION + 3_001).toISOString() })).toBeNull();
    expect(f.calls.filter((u) => u === MATCHES_URL).length).toBe(1);
    r.dispose();
  });

  it("two matches within the tolerance: none (never a guess)", async () => {
    const f = fakeFetch({ [MATCHES_URL]: { matches: [header('m1', 'MP2', START - 1_000), header('m2', 'MP2', START + 1_000)] } });
    const r = liveMatchReport(() => undefined, { session: fakeSession('signed-in'), fetch: f });
    r.matchOf(row);
    await settle();
    expect(r.matchOf(row)).toBeNull();
    r.dispose();
  });

  it("signed out: nothing asked, nothing joined", async () => {
    const f = fakeFetch({});
    const r = liveMatchReport(() => undefined, { session: fakeSession('signed-out'), fetch: f });
    expect(r.matchOf(row)).toBeNull();
    await settle();
    expect(f.calls).toEqual([]);
    r.dispose();
  });

  it("the tolerance is central own (REPLAY_JOIN_TOLERANCE_MS_ADAPTATION)", () => {
    const src = readFileSync(resolve(here, '../../../central/src/stats/matchRecords.ts'), 'utf-8');
    const m = /export const REPLAY_JOIN_TOLERANCE_MS_ADAPTATION = ([\d_]+);/.exec(src);
    expect(m).not.toBeNull();
    expect(Number(m![1]!.replace(/_/g, ''))).toBe(MATCH_REPORT_JOIN_MS_ADAPTATION);
  });

  it("open reads the match route; a 404 is gone; a bad answer failed", async () => {
    const f = fakeFetch({ [`/api/stats/match/${encodeURIComponent(MATCH_ID)}`]: RAW, '/api/stats/match/bad': { nope: 1 } });
    let n = 0;
    const r = liveMatchReport(() => { n++; }, { session: fakeSession('signed-in'), fetch: f });
    r.open(MATCH_ID);
    expect(r.view(MATCH_ID).kind).toBe('loading');
    await settle();
    const v = r.view(MATCH_ID);
    expect(v.kind).toBe('ok');
    expect(v.kind === 'ok' ? v.data.players.length : 0).toBe(3);
    r.open('gone');
    r.open('bad');
    await settle();
    expect([r.view('gone').kind, r.view('bad').kind]).toEqual(['missing', 'failed']);
    expect(n).toBeGreaterThan(0);
    r.dispose();
  });

  it("a view never asked for is asked for once (a reload on the report address)", async () => {
    const f = fakeFetch({ '/api/stats/match/m9': RAW });
    const r = liveMatchReport(() => undefined, { session: fakeSession('signed-in'), fetch: f });
    expect(r.view('m9').kind).toBe('loading');
    r.view('m9');
    await settle();
    expect(f.calls).toEqual(['/api/stats/match/m9']);
    r.dispose();
  });
});

describe("LUI-19: the route", () => {
  it("watch/report/<id> encodes and decodes; Back is Replays", () => {
    const A: Adapters = { ...sampleAdapters(), matchReport: fakeReport() };
    const S = createState(A);
    S.screen = 'report';
    S.rp = { ...S.rp, match: MATCH_ID };
    expect(encodeLauncherPath(S, A)).toBe(`watch/report/${encodeURIComponent(MATCH_ID)}`);
    expect(launcherPageKey(S, A)).toBe(`report:${MATCH_ID}`);
    expect(launcherParentKey(S, A)).toBe('replays');
    expect(launcherBackLabel(S)).toBe('Replays');
    const T = createState(A);
    decodeLauncherPath(`/watch/report/${encodeURIComponent(MATCH_ID)}`, '/', T, A);
    expect([T.screen, T.rp.match]).toEqual(['report', MATCH_ID]);
    const U = createState(A);
    decodeLauncherPath('/watch', '/', U, A);
    expect(U.screen).toBe('replays');
    expect(launcherPathSamples()).toContain('watch/report/x');
  });
});

describe("LUI-19: the pad", () => {
  let page: ConsolePage | null = null;
  const stubWatch = (id: string): ReplayWatch => ({ id, press() {}, focused: () => null, lock() {}, locked: () => false, close() {} });
  const boot = (report: MatchReportAdapter | null) => {
    mountShell(document);
    const base = sampleAdapters();
    const row: ReplayListRow = { id: 'a', map: 'Frostfire', stem: 'MP2', rules: 'classic', when: '2026-10-03 21:30', length: '12:34', players: 2, names: 'Alpha, Bravo', started: '2026-10-03T21:30:00.000Z' };
    const A: Adapters = {
      ...base, ...(report ? { matchReport: report } : {}),
      replays: { ...base.replays, view: () => ({ kind: 'ok', entries: [row] }), watch: (id) => stubWatch(id) },
    };
    page = bootConsole(document, window, A, { keymap: true });
    page.ctl.doAct('replays');
    return page.ctl;
  };

  it("Triangle on a stored match opens its report; Circle returns to the same replay", () => {
    const report = fakeReport();
    const ctl = boot(report);
    expect(handledKeys(ctl.S, ctl.A)!.triangle).toBe('report');
    expect(prompts(ctl.S, ctl.A).map((p) => [p.k, p.label])).toContainEqual(['triangle', 'Match report']);
    ctl.press('triangle');
    expect([ctl.S.screen, ctl.S.rp.match]).toEqual(['report', MATCH_ID]);
    expect(report.opened).toEqual([MATCH_ID]);
    expect(handledKeys(ctl.S, ctl.A)).toMatchObject({ circle: 'back', up: 'move', down: 'move' });
    ctl.press('down');
    expect(ctl.S.rp.prow).toBe(1);
    ctl.press('circle');
    expect([ctl.S.screen, ctl.S.rp.row]).toEqual(['replays', 0]);
    page?.dispose(); page = null;
  });

  it("no stored match: Triangle is the account as before, and the bar says so", () => {
    const ctl = boot(null);
    expect(handledKeys(ctl.S, ctl.A)!.triangle).toBe('account');
    expect(prompts(ctl.S, ctl.A).some((p) => p.label === 'Match report')).toBe(false);
    page?.dispose(); page = null;
  });

  it("the card action click opens the report as Triangle does", () => {
    const ctl = boot(fakeReport());
    ctl.pointer('replay-report', { i: '0' });
    expect(ctl.S.screen).toBe('report');
    page?.dispose(); page = null;
  });

  it("the player order is the drawn order", () => {
    expect(reportPlayers(DATA).map((p) => p.name)).toEqual(['Alpha', 'Charlie', 'Bravo']);
  });
});

/**
 * The review of 437b7f9e4d (FAIL, one finding and a second): the report scored a respawn match from clamped player
 * scores, so SEALs 5 and -3 against Terrorists 3 read "SEALs win 5-3" where the match page says "Terrorists win 3-2"; and
 * a match still running (`live`) was given a winner. The report now reads every figure as central stores it and scores
 * the match by the match page rule (`../../src/matchPage` `matchTitle`, its `resultOf`), held equal here case by case.
 */
describe("LUI-19: the score and the winner are the match page own", () => {
  const RESPAWN = {
    ...RAW,
    match: { ...RAW.match, settings: { lobbyName: 'Friday night', respawn: true } },
    players: [
      { name: 'Alpha', bot: false, side: 0, kills: 6, deaths: 2, headShots: 0, hits: 0, shots: 0, score: 5, assists: 0 },
      { name: 'Delta', bot: false, side: 0, kills: 0, deaths: 3, headShots: 0, hits: 0, shots: 0, score: -3, assists: 0 },
      { name: 'Bravo', bot: false, side: 1, kills: 3, deaths: 6, headShots: 0, hits: 0, shots: 0, score: 3, assists: 0 },
    ],
  };
  const kicker = (raw: unknown): string => drawReport({ kind: 'ok', data: reportDataOf(raw) }).querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent!;
  /** The match page title result words, its en dash read as the report hyphen: "Terrorists win 3-2", "Draw 1-1". */
  const pageWords = (raw: unknown): string => /: (.*) · SOCOM II Legacy$/.exec(matchTitle(raw as MatchPageData))![1]!.replace(/–/g, '-');

  it("the reviewer example: SEALs 5 and -3 against Terrorists 3 is Terrorists win 3-2, as the match page says", () => {
    expect(kicker(RESPAWN)).toBe('Terrorists win 3-2');
    expect(kicker(RESPAWN)).toBe(pageWords(RESPAWN));
  });

  it("the rounds won, a draw and a respawn draw read as the match page reads them", () => {
    const draw = { ...RAW, rounds: [{ round: 1, winner: 0, reason: 'elimination', ms: 1 }, { round: 2, winner: 1, reason: 'elimination', ms: 1 }] };
    const respawnDraw = { ...RESPAWN, players: [RESPAWN.players[0]!, { ...RESPAWN.players[2]!, score: 5 }] };
    for (const raw of [RAW, draw, RESPAWN, respawnDraw]) expect(kicker(raw)).toBe(pageWords(raw));
    expect(kicker(draw)).toBe('Draw 1-1');
    expect(kicker(respawnDraw)).toBe('Draw 5-5');
  });

  it("HS-041: a 6-5 with one round's report missing is still the SEALs' win, as the match page says; every round stored, a live or open match, and an answer without the tallies as before", () => {
    const rounds = (seals: number, terrorists: number) => Array.from({ length: seals + terrorists }, (_, i) => ({ round: i + 1, winner: i < seals ? 0 : 1, reason: 'elimination', ms: 1 }));
    const [bravo, alpha] = RAW.players;
    const lost = { ...RAW, players: [{ ...bravo!, roundsWon: 5, roundsLost: 6 }, { ...alpha!, roundsWon: 6, roundsLost: 5 }], rounds: rounds(5, 5) };
    const whole = { ...lost, rounds: rounds(6, 5) };
    const older = { ...RAW, rounds: rounds(5, 5) };
    const stale = { ...lost, match: { ...RAW.match, live: false, ended: null, endedAt: null } };
    expect([lost, whole, older, stale].map(kicker)).toEqual(['SEALs win 6-5', 'SEALs win 6-5', 'Draw 5-5', 'SEALs 5-5 Terrorists']);
    for (const raw of [lost, whole, older, stale]) expect(kicker(raw)).toBe(pageWords(raw));
    expect(kicker({ ...lost, match: { ...RAW.match, live: true, ended: null, endedAt: null } })).toBe('In progress · SEALs 5-5 Terrorists');
  });

  it("a negative score is drawn as the match page draws it, a minus and the number", () => {
    const box = drawReport({ kind: 'ok', data: reportDataOf(RESPAWN) });
    const delta = [...box.querySelectorAll<HTMLElement>('.cx-browse__row')].find((r) => r.querySelector('.cx-tv-name')!.textContent === 'Delta')!;
    const figs = [...delta.querySelectorAll<HTMLElement>('.cx-browse__fig')].map((f) => [f.querySelector('.cx-tv-cap')!.textContent, f.querySelector('.cx-tv-fig')!.textContent]);
    expect(figs).toContainEqual(['Score', '-3']);
  });

  it("a match that never closed and is no longer live names no winner: the score SEALs first, as the match page says it", () => {
    // central serves an open match past its stale time with live false (statsApiHttp `publicMatchOf`); the match page
    // title for it is the map and SEALs s-t Terrorists, no winner (`matchTitle`, its ended null branch)
    const stale = { ...RAW, match: { ...RAW.match, live: false, ended: null, endedAt: null } };
    expect(kicker(stale)).toBe('SEALs 4-2 Terrorists');
    expect(kicker(stale)).toBe(pageWords(stale));
  });

  it("a match still running names no winner: In progress, and the score so far SEALs first", () => {
    const live = { ...RAW, match: { ...RAW.match, live: true, ended: null, endedAt: null } };
    expect(reportDataOf(live).live).toBe(true);
    expect(kicker(live)).toBe('In progress · SEALs 4-2 Terrorists');
    expect(kicker(live)).not.toMatch(/win/);
  });
});
