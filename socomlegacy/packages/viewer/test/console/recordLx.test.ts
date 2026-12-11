// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FRIENDS_EMPTY_HINT_ADAPTATION, RECORD_DESC, recordHtml, recordRows } from '../../src/console/render/profile';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters, type ProfileAdapter, type RecordStanding, type ServiceRecordView } from '../../src/console/state';

/**
 * LUI-14 (docs/plans/2026-12-09-launcher-submenus.md, "Service record"; was LR-4's label and value rows): the Service
 * record on LUI-0's Browse template (`render/browse.ts`). The list at the left, one scroll box, in sections under their
 * heads: PLAYER INFO whole as the server serves it, the account, the leaderboard's figures (each marked Ours), the
 * account's place on every board, kills by weapon, maps played, the loadouts (map names, never a code). The card at the
 * right: the name, the rank with its mark, the clan, the ranking and the score, and Refresh. What it says is the
 * server's (CX.R5): a section the data lacks is not drawn, a section being read or refused is the shared block. Every
 * row keeps the act `pfrec` and its index, so the pad, the pointer and the keyboard reach it as before. A browser
 * adaptation.
 */
const SIGNED_IN: ServiceRecordView = {
  kind: 'signed-in', name: 'Hawk', rank: { medal: 5, rank: 'ADMIRAL', band: 'Top 5%', mark: 'star', picture: null },
  record: { kind: 'ok', clan: 'Delta', friends: 3, ignored: 1, ladder: 'Posted', note: { text: 'Posted to the ladder', adaptation: true }, rows: [{ label: 'SCORE:', value: '120' }, { label: 'HOMETOWN:', value: 'Reno' }, { label: ' ', value: ' ' }] },
  loadouts: { kind: 'ok', missions: [{ mission: 'MP2', seal: 'Set', terrorist: 'Not set' }] },
};
const STANDING: RecordStanding = {
  positions: { kind: 'ok', value: [
    { by: 'score', label: 'Score', all: { pos: 3, total: 40 }, week: { pos: 1, total: 4 }, day: null },
    { by: 'kd', label: 'K/D', all: null, week: null, day: null },
  ] },
  career: { kind: 'ok', value: { rating: 1234, figures: [{ label: 'K/D', value: '1.50' }, { label: 'Respawn kills', value: '7' }] } },
  weapons: { kind: 'ok', value: [{ name: 'M4A1', kills: 12 }] },
  maps: { kind: 'ok', value: [{ name: 'Frostfire', matches: 5 }] },
};
function draw(view: ServiceRecordView, standing: RecordStanding | null = STANDING, rec = 0) {
  const A: Adapters = sampleAdapters();
  A.profile = { record: () => view, standing: () => standing, locked: () => null } as unknown as ProfileAdapter;
  const S = createState(A);
  S.screen = 'record';
  S.pf.rec = rec;
  const box = document.createElement('div');
  box.innerHTML = recordHtml(S, A);
  return { box, A };
}
const rows = (box: HTMLElement): HTMLElement[] => [...box.querySelectorAll<HTMLElement>('.cx-browse__list .cx-browse__row')];
const name = (r: HTMLElement): string => r.querySelector('.cx-tv-name')?.textContent ?? '';
const figs = (r: HTMLElement): string[] => [...r.querySelectorAll('.cx-browse__fig .cx-tv-fig')].map((f) => f.textContent ?? '');
const heads = (box: HTMLElement): string[] => [...box.querySelectorAll('.cx-browse__list .cx-record__head')].map((h) => h.textContent ?? '');
const facts = (box: HTMLElement): [string, string][] => [...box.querySelectorAll('.cx-browse__card dt')].map((dt) => [dt.textContent ?? '', dt.nextElementSibling?.textContent ?? '']);

describe('LUI-14: the Service record on the Browse template', () => {
  it('the panel head keeps its crumb, its title and a plain description; the body is the Browse list and card', () => {
    const { box } = draw(SIGNED_IN);
    expect(box.querySelector('h1.cx-title')!.textContent).toBe('Service record');
    expect(box.querySelector('.cx-back')!.textContent).toBe('Profile');
    expect(box.querySelector('.cx-screenhead__desc')!.textContent).toBe(RECORD_DESC);
    expect(RECORD_DESC).not.toMatch(/PLAYER INFO|original/);
    expect(box.querySelector('.cx-browse .cx-browse__list[data-scroll]')).not.toBeNull();
    expect(box.querySelector('.cx-browse .cx-browse__card')).not.toBeNull();
    expect(box.querySelector('.cx-rlist')).toBeNull();
  });

  it('the sections in order, each under its head; PLAYER INFO whole, a blank row left out', () => {
    const { box } = draw(SIGNED_IN);
    expect(heads(box)).toEqual(['Player info', 'Account', 'Leaderboard', 'Board positions', 'Kills by weapon', 'Maps played', 'Loadouts']);
    expect(rows(box).map(name)).toEqual([
      'Posted to the ladder', 'SCORE:', 'HOMETOWN:',
      'Friends', 'Ignored', 'Ladder',
      'K/D', 'Respawn kills',
      'Score', 'K/D',
      'M4A1', 'Frostfire', 'Frostfire',
    ]);
  });

  it('a short value is a figure at the right, a long text its line; the leaderboard figures carry the Ours mark', () => {
    const { box } = draw(SIGNED_IN);
    const r = rows(box);
    expect(figs(r[1]!)).toEqual(['120']);
    expect(figs(r[2]!)).toEqual(['Reno']);
    expect(figs(r[6]!)).toEqual(['1.50']);
    expect(r[6]!.querySelector('.cx-ours')).not.toBeNull();
    expect(r[7]!.querySelector('.cx-ours')).not.toBeNull();
    expect(r[1]!.querySelector('.cx-ours')).toBeNull();
    expect(r[0]!.getAttribute('aria-disabled')).toBe('true');                  // a note: Cross does nothing on it
  });

  it('a board: its place in each period; a period it is not on says so; a board it is on in no period says Not on this board yet', () => {
    const { box } = draw(SIGNED_IN);
    const score = rows(box)[8]!;
    expect(figs(score)).toEqual(['3 of 40', '1 of 4', 'Not yet']);
    expect([...score.querySelectorAll('.cx-browse__fig .cx-tv-cap')].map((c) => c.textContent)).toEqual(['All time', 'This week', 'Today']);
    expect(score.getAttribute('aria-label')).toContain('Today not on this board yet');
    const kd = rows(box)[9]!;
    expect(figs(kd)).toEqual([]);
    expect(kd.querySelector('.cx-tv-sub')!.textContent).toBe('Not on this board yet');
  });

  it('weapons and maps with their counts; a loadout row names its map, never its code', () => {
    const { box } = draw(SIGNED_IN);
    const r = rows(box);
    expect(figs(r[10]!)).toEqual(['12']);
    expect(figs(r[11]!)).toEqual(['5']);
    expect(name(r[12]!)).toBe('Frostfire');
    expect(r[12]!.querySelector('.cx-tv-sub')!.textContent).toBe('SEAL Set · Terrorist Not set');
    expect(box.textContent).not.toMatch(/\bMP\d/);
  });

  it('each row keeps the act pfrec and its index, as recordRows lists them; the focused row is the pad one', () => {
    const { box, A } = draw(SIGNED_IN, STANDING, 2);
    const r = rows(box);
    expect(r).toHaveLength(recordRows(A).length);
    r.forEach((x, i) => { expect([x.dataset['act'], x.dataset['i']]).toEqual(['pfrec', String(i)]); });
    expect(r.filter((x) => x.classList.contains('is-focused')).map(name)).toEqual(['HOMETOWN:']);
  });

  it('the card: the name, the rank with its mark and medal, the clan, the ranking and the score, and Refresh', () => {
    const { box } = draw(SIGNED_IN);
    const card = box.querySelector<HTMLElement>('.cx-browse__card')!;
    expect(card.querySelector('h2')!.textContent).toBe('Hawk');
    const rank = card.querySelector<HTMLElement>('[data-rank]')!;
    expect(rank.textContent).toBe('ADMIRAL');
    expect([rank.dataset['medal'], rank.dataset['mark'], rank.getAttribute('title')]).toEqual(['5', 'star', 'Top 5%']);
    expect(facts(box)).toEqual([['Clan', 'Delta'], ['Ranking', '3 of 40'], ['Score', '1,234']]);
    expect(card.querySelector('.cx-browse__action')!.textContent).toBe('Refresh');
  });

  it('no standing (signed out of the boards, or a 401): no board, no leaderboard, no error; the card says only what it has', () => {
    const { box } = draw({ ...SIGNED_IN, rank: null }, null);
    expect(heads(box)).toEqual(['Player info', 'Account', 'Loadouts']);
    expect(box.querySelector('[data-state="error"]')).toBeNull();
    expect(box.querySelector('[data-rank]')).toBeNull();
    expect(facts(box)).toEqual([['Clan', 'Delta']]);
    const none = draw(SIGNED_IN, { ...STANDING, positions: { kind: 'none' } }).box;
    expect(heads(none)).not.toContain('Board positions');
    expect(none.querySelector('[data-state="error"]')).toBeNull();
  });

  it('a section being read or refused is the shared block, in its place under its head', () => {
    const { box } = draw({ ...SIGNED_IN, record: { kind: 'loading' } }, { ...STANDING, positions: { kind: 'failed', words: 'Server unavailable.' }, weapons: { kind: 'loading' }, maps: { kind: 'ok', value: [] } });
    const states = [...box.querySelectorAll<HTMLElement>('.cx-browse__list [data-state]')].map((s) => [s.dataset['state'], s.querySelector('.cx-state__title')!.textContent]);
    expect(states).toEqual([
      ['loading', 'Reading your record'],
      ['error', 'Server unavailable.'],
      ['loading', 'Reading your kills by weapon'],
      ['empty', 'No maps yet'],
    ]);
  });

  it('a refused record: its words and Cross Try again; signed out: the block and Cross Sign in, no card', () => {
    const { box } = draw({ ...SIGNED_IN, record: { kind: 'failed', words: 'Server unavailable.' } });
    const st = box.querySelector<HTMLElement>('.cx-browse__list [data-state="error"]')!;
    expect(st.querySelector('.cx-state__title')!.textContent).toBe('Server unavailable.');
    expect(st.querySelector('.cx-state__hint')!.textContent).toBe('Try again');
    const out = draw({ kind: 'signed-out', line: 'Sign in to see your record' }, null).box;
    expect(rows(out)).toEqual([]);
    expect(out.querySelector('[data-state] .cx-state__line')!.textContent).toBe('Sign in to see your record');
    expect(out.querySelector('[data-state] .cx-state__hint')!.textContent).toBe('Sign in');
    expect(out.querySelector('.cx-browse__card')).toBeNull();
  });

  it('FRIENDS_EMPTY_HINT_ADAPTATION: an empty friends list adds its one line after Friends; a list with friends does not', () => {
    const ok = SIGNED_IN.record.kind === 'ok' ? SIGNED_IN.record : null;
    const empty = draw({ ...SIGNED_IN, record: { ...ok!, friends: 0 } }).box;
    const r = rows(empty).map(name);
    expect(r[r.indexOf('Friends') + 1]).toBe(FRIENDS_EMPTY_HINT_ADAPTATION);
    expect(draw(SIGNED_IN).box.textContent).not.toContain(FRIENDS_EMPTY_HINT_ADAPTATION);
  });

  // The render of 6885ac6167: one match cut short (bots, a short run) left PLAYER INFO unposted (central counts only a
  // counted result into the record) while Maps played listed it (every ended match). The page must not say both.
  it('a record with no counted match beside a map played says so in words that agree with the map list', () => {
    const ok = SIGNED_IN.record.kind === 'ok' ? SIGNED_IN.record : null;
    const view = { ...SIGNED_IN, record: { ...ok!, note: { text: 'No matches recorded yet', adaptation: false } } };
    const played = draw(view, { ...STANDING, maps: { kind: 'ok', value: [{ name: 'Frostfire', matches: 1 }] } }).box;
    const first = rows(played)[0]!;
    expect(name(first)).toBe('No counted match yet');
    expect(first.querySelector('.cx-tv-sub')!.textContent).toBe('Maps played below lists every match that ended');
    expect(played.textContent).not.toContain('No matches recorded yet');
    const none = draw(view, { ...STANDING, maps: { kind: 'ok', value: [] } }).box;
    expect(name(rows(none)[0]!)).toBe('No matches recorded yet');
  });

  it('every server string is text, in the rows, the heads, the card and its attributes', () => {
    const evil = '<img src=x onerror=1>';
    const medal = { medal: 5, rank: evil, band: '"><b>B</b>', mark: 'medal' as const, picture: 'data:image/png;base64,AA' };
    const { box } = draw(
      { ...SIGNED_IN, rank: medal, name: evil, record: { kind: 'ok', clan: '<b>C</b>', friends: 0, ignored: 0, ladder: '', note: null, rows: [{ label: '<b>X</b>', value: evil }] }, loadouts: { kind: 'ok', missions: [{ mission: evil, seal: evil, terrorist: '<b>T</b>' }] } },
      { ...STANDING, weapons: { kind: 'ok', value: [{ name: evil, kills: 1 }] }, maps: { kind: 'ok', value: [{ name: '<b>M</b>', matches: 1 }] }, positions: { kind: 'failed', words: evil } },
    );
    expect(box.querySelector('img:not([data-medal-picture]), b')).toBeNull();
    expect(box.querySelectorAll('img[data-medal-picture]')).toHaveLength(1);
  });
});
