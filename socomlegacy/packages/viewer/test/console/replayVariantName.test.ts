// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { liveReplays } from '../../src/console/adapters/replays';
import { mountReplayPage, type ReplayPageDisc } from '../../src/console/render/replayPublic';
import { replaysHtml } from '../../src/console/render/replays';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters, type ReplayRow } from '../../src/console/state';
import { replaysOf, type ReplayEntry } from '../../src/modern/replays/data';
import type { ReplayStage } from '../../src/modern/replays/stage';
import { fakeSession } from '../modern/lobbies/fixtures';

/**
 * REPLAY-MAP-VARIANT (LATER 1799; product track, an adaptation: the original has no Day maps; the owner, 2026-11-29: "make
 * sure abandoned night and day are showing properly as well"): a replay record's `variant` names its map -- the list row,
 * the drawer, the public page's head and its still -- for all four of Rat's Nest and Abandoned, Day and Night, and a Night
 * match is never Day (nor a Day match plain). Invented ids.
 */
const CASES: ReadonlyArray<readonly [label: string, stem: string, variant: 'day' | 'night', name: string]> = [
  ["Rat's Nest Day", 'MP8', 'day', "Rat's Nest (Day)"], ["Rat's Nest Night", 'MP8', 'night', "Rat's Nest"],
  ['Abandoned Day', 'MP5', 'day', 'Abandoned (Day)'], ['Abandoned Night', 'MP5', 'night', 'Abandoned'],
];
const ID = '00000000000000b1';
const BASE = 'https://socom2legacy.com';
const record = (stem: string, variant?: string): Record<string, unknown> => ({
  id: ID, room: `${stem}/classic`, map: stem, rules: 'classic', startedAt: '2026-11-29T01:41:00Z', seconds: 90,
  players: [{ name: 'Alpha', team: 'seals' }], ...(variant ? { variant } : {}),
});

describe('REPLAY-MAP-VARIANT: the console list and drawer', () => {
  it.each(CASES)('%s: the row and the drawer say the variant\'s name; the still is the variant\'s', (_l, stem, variant, name) => {
    const row: ReplayRow = { id: 'a', map: stem, stem, variant, rules: 'Suppression', when: '2026-11-29 01:41', length: '1:30', players: 1, names: 'Alpha' };
    const A: Adapters = sampleAdapters();
    A.replays = { ...A.replays, view: () => ({ kind: 'ok', entries: [row] }) };
    const S = createState(A);
    S.screen = 'replays';
    const box = document.createElement('div');
    box.innerHTML = replaysHtml(S, A);
    expect(box.querySelector('.cx-browse__row .cx-tv-name')!.textContent).toBe(name);
    expect(box.querySelector('.cx-browse__card h2.cx-tv-hero')!.textContent).toBe(name);
    expect(box.querySelector('.cx-browse__hero > img')!.getAttribute('src')).toBe(`/api/maps/${stem}/${variant}/still.png`);
    if (variant === 'night') expect(box.innerHTML).not.toMatch(/\(Day\)/);
    else expect(box.querySelector('.cx-browse__row .cx-tv-name')!.textContent).toMatch(/\(Day\)$/);
  });

  it.each(CASES)('%s: the adapter\'s row carries the variant\'s name from the record', async (_l, stem, variant, name) => {
    const entry = replaysOf({ replays: [record(stem, variant)] })[0]!;
    const session = fakeSession('signed-in');
    const rp = liveReplays(() => {}, { session, source: { list: async () => [entry] }, doc: document, keyboard: false, disc: () => 'ready' });
    await rp.refresh();
    const v = rp.view();
    const rows: readonly ReplayRow[] = v.kind === 'ok' ? v.entries : [];
    expect(rows.map((r) => r.map)).toEqual([name]);
  });
});

function disc(): ReplayPageDisc {
  return { state: () => 'empty', error: () => '', choose: async () => false, chooseFolder: async () => false, onChange: () => () => {} };
}
const stage = (): ReplayStage => ({ open: (_e: ReplayEntry) => new Promise(() => {}) } as ReplayStage);
afterEach(() => { document.body.replaceChildren(); });

describe('REPLAY-MAP-VARIANT: the public replay page', () => {
  it.each(CASES)('%s: the head is the variant\'s name and the stills are the variant\'s', async (_l, stem, variant, name) => {
    document.body.innerHTML = `<div class="cx-backdrop" id="backdrop"><img alt="" /></div><div class="cx-app"><header id="header"></header><main class="cx-stage" id="stage"></main><footer id="legend"></footer></div><div id="overlay"></div>`;
    const fetchFn = (async () => new Response(JSON.stringify(record(stem, variant)), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    mountReplayPage(document, window, { kind: 'replay', id: ID, match: null }, { base: BASE, fetch: fetchFn, disc: disc(), stage: stage(), frame: () => {}, navigate: () => {} });
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector('[data-replay-page] .cx-title')!.textContent!.trim()).toBe(name);
    // a Day variant asks its own still; a night match the plain map's (the night one), never a Day still
    const want = `${BASE}/api/maps/${stem}${variant === 'day' ? '/day' : ''}/still.png`;
    expect(document.querySelector('#backdrop img')!.getAttribute('src')).toBe(want);
    expect(document.querySelector('img[data-replay-still]')!.getAttribute('src')).toBe(want);
  });
});
