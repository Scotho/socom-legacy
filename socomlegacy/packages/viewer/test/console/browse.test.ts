// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  OURS_TITLE, OURS_WORD, browseCardHtml, browseHtml, browseMapStill, browseRowHtml, browseTabsHtml, oursHtml, stateBlockHtml, stillHtml,
  type BrowseCard, type BrowseRow,
} from '../../src/console/render/browse';

/**
 * LUI-0 (docs/plans/2026-12-09-launcher-submenus.md; LUI.R3, the seat on the owner's design review of 2026-12-09): the
 * Browse template as launcher parts -- a list on the left (a map still when the row names a map, the name and one line
 * under it, the figures at the right in mono), a detail card on the right (the still as its hero, the facts, the actions
 * with their buttons), the tabs L1 / R1 step, the one gold focus on every row, and the one empty / loading / error block.
 * What a screen shows is its own (LUI-7, LUI-9, LUI-14 build on these parts); this file pins the parts. A browser
 * adaptation: the launcher look, nothing of the game.
 */

const box = (html: string): HTMLElement => {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d;
};

const ROWS: BrowseRow[] = [
  {
    id: 'm1', title: 'Frostfire', sub: 'Demolition, 6 rounds',
    still: { src: '/api/maps/MP1/still.png', alt: 'Frostfire', key: 'MP1' },
    figures: [{ value: 'WON 4-2', tone: 'good' }, { value: '12 / 5', label: 'K / D' }],
  },
  { id: 'm2', title: 'Desert Glory', sub: 'Extraction, 4 rounds', still: { src: null, alt: 'Desert Glory' }, figures: [{ value: 'LOST 1-3', tone: 'bad' }] },
  { id: 'm3', title: 'Room <b>three</b>', figures: [{ value: '3', label: 'Assists', ours: true }] },
];

const CARD: BrowseCard = {
  label: 'Match on Frostfire',
  title: 'Frostfire',
  kicker: 'Demolition',
  still: { src: '/api/maps/MP1/still.png', alt: 'Frostfire', key: 'MP1' },
  facts: [{ label: 'Rules', value: 'Classic' }, { label: 'Length', value: '16:30' }, { label: 'Assists', value: '3', ours: true }],
  actions: [{ button: 'cross', label: 'Watch', act: 'replay-watch' }, { button: 'square', label: 'Share', act: 'replay-share', muted: true }],
};

describe("LUI-0: a Browse render of a fixed row set", () => {
  const draw = (focus = 1) => box(browseHtml(ROWS, { key: 'replays', act: 'replay', focus, label: 'Your matches', card: CARD, foot: '3 saved' }));

  it("draws the list on the left and the card on the right, inside one template", () => {
    const d = draw();
    const t = d.querySelector('.cx-browse')!;
    expect(t).not.toBeNull();
    const main = t.querySelector(':scope > .cx-browse__main')!;
    expect(main).not.toBeNull();
    const list = main.querySelector('.cx-browse__list')!;
    expect(list.hasAttribute('data-scroll')).toBe(true);
    expect(list.getAttribute('data-key')).toBe('browse-replays');
    expect(list.getAttribute('aria-label')).toBe('Your matches');
    expect(t.querySelector(':scope > .cx-browse__card')).not.toBeNull();
    // the card follows the list column: list left, card right
    expect([...t.children].map((c) => c.className)).toEqual(['cx-browse__main', 'cx-browse__card']);
    expect(main.querySelector('.cx-browse__foot')!.textContent).toBe('3 saved');
  });

  it("every row is a direct child of the scroll box, a button with the act, its index and its focus key", () => {
    const list = draw().querySelector('.cx-browse__list')!;
    const rows = [...list.children] as HTMLElement[];
    expect(rows).toHaveLength(3);
    rows.forEach((r, i) => {
      expect(r.tagName).toBe('BUTTON');
      expect(r.classList.contains('cx-browse__row')).toBe(true);
      expect(r.dataset['act']).toBe('replay');
      expect(r.dataset['i']).toBe(String(i));
      expect(r.dataset['fk']).toBe(`replays-${ROWS[i]!.id}`);
    });
  });

  it("the focused row alone carries the focus classes: the one gold focus and is-focused", () => {
    const rows = [...draw(1).querySelectorAll<HTMLElement>('.cx-browse__row')];
    expect(rows.every((r) => r.classList.contains('cx-focus-gold'))).toBe(true);
    expect(rows.map((r) => r.classList.contains('is-focused'))).toEqual([false, true, false]);
    expect([...draw(-1).querySelectorAll('.cx-browse__row.is-focused')]).toHaveLength(0);
  });

  it("a row that names a map draws its still (the picture, or its name where there is none); a row without one draws no slot", () => {
    const rows = [...draw().querySelectorAll<HTMLElement>('.cx-browse__row')];
    const img = rows[0]!.querySelector<HTMLImageElement>('.cx-browse__still > img')!;
    expect(img.getAttribute('src')).toBe('/api/maps/MP1/still.png');
    expect(img.dataset['mapStill']).toBe('MP1');
    expect(rows[0]!.classList.contains('has-still')).toBe(true);
    const guide = rows[1]!.querySelector('.cx-browse__still.is-guide')!;
    expect(guide.textContent).toBe('Desert Glory');
    expect(rows[1]!.querySelector('img')).toBeNull();
    expect(rows[2]!.querySelector('.cx-browse__still')).toBeNull();
    expect(rows[2]!.classList.contains('has-still')).toBe(false);
  });

  it("the name and one line under it in the type roles; the figures at the right in mono, toned, with their labels", () => {
    const r = draw().querySelector<HTMLElement>('.cx-browse__row')!;
    expect(r.querySelector('.cx-browse__text .cx-tv-name')!.textContent).toBe('Frostfire');
    expect(r.querySelector('.cx-browse__text .cx-tv-sub')!.textContent).toBe('Demolition, 6 rounds');
    const figs = [...r.querySelectorAll<HTMLElement>('.cx-browse__figs > .cx-browse__fig')];
    expect(figs.map((f) => f.querySelector('.cx-tv-fig')!.textContent)).toEqual(['WON 4-2', '12 / 5']);
    expect(figs[0]!.classList.contains('is-good')).toBe(true);
    expect(figs[1]!.querySelector('.cx-tv-cap')!.textContent).toBe('K / D');
    expect(figs[0]!.querySelector('.cx-tv-cap')).toBeNull();
  });

  it("a row without a sub-line draws none; a figure the original never showed wears the Ours mark", () => {
    const r = draw().querySelectorAll<HTMLElement>('.cx-browse__row')[2]!;
    expect(r.querySelector('.cx-tv-sub')).toBeNull();
    const ours = r.querySelector('.cx-browse__fig .cx-ours')!;
    expect(ours.textContent).toBe(OURS_WORD);
    expect(ours.getAttribute('title')).toBe(OURS_TITLE);
  });

  it("escapes every word it is given, in the text and in the label", () => {
    const r = draw().querySelectorAll<HTMLElement>('.cx-browse__row')[2]!;
    expect(r.querySelector('b')).toBeNull();
    expect(r.querySelector('.cx-tv-name')!.textContent).toBe('Room <b>three</b>');
    expect(r.getAttribute('aria-label')).toContain('Room <b>three</b>');
  });

  it("a row reads aloud as its name, its line and its figures, an Ours figure said so; a label given is used whole", () => {
    const rows = [...draw().querySelectorAll<HTMLElement>('.cx-browse__row')];
    expect(rows[0]!.getAttribute('aria-label')).toBe('Frostfire, Demolition, 6 rounds, WON 4-2, K / D 12 / 5');
    expect(rows[2]!.getAttribute('aria-label')).toBe('Room <b>three</b>, Assists 3 (Ours)');
    const own = box(browseRowHtml({ id: 'x', title: 'X', label: 'Said whole' }, 0, { focused: false, act: 'a', key: 'k' }));
    expect(own.querySelector('button')!.getAttribute('aria-label')).toBe('Said whole');
  });

  it("LUI-7: a row may carry a second line under its name, after the first, said after it", () => {
    const d = box(browseRowHtml({ id: 'x', title: 'Frostfire', sub: 'classic', sub2: '12:34 · 2026-10-03' }, 0, { focused: false, act: 'a', key: 'k' }));
    const subs = [...d.querySelectorAll('.cx-browse__text > .cx-tv-sub')].map((s) => s.textContent);
    expect(subs).toEqual(['classic', '12:34 · 2026-10-03']);
    expect(d.querySelector('button')!.getAttribute('aria-label')).toBe('Frostfire, classic, 12:34 · 2026-10-03');
    const one = box(browseRowHtml({ id: 'y', title: 'T', sub: 'only' }, 0, { focused: false, act: 'a', key: 'k' }));
    expect(one.querySelectorAll('.cx-tv-sub')).toHaveLength(1);
  });

  it("a muted row says it cannot be opened; a marked row carries its mark", () => {
    const d = box(browseRowHtml({ id: 'x', title: 'X', muted: true, marked: true }, 4, { focused: true, act: 'a', key: 'k' }));
    const r = d.querySelector<HTMLElement>('.cx-browse__row')!;
    expect(r.getAttribute('aria-disabled')).toBe('true');
    expect(r.classList.contains('is-muted')).toBe(true);
    expect(r.classList.contains('is-marked')).toBe(true);
    expect(r.classList.contains('is-focused')).toBe(true);
    expect(r.dataset['i']).toBe('4');
  });

  it("no card asked, none drawn; no foot asked, none drawn", () => {
    const d = box(browseHtml(ROWS, { key: 'k', act: 'a', focus: 0, label: 'L' }));
    expect(d.querySelector('.cx-browse__card')).toBeNull();
    expect(d.querySelector('.cx-browse__foot')).toBeNull();
  });
});

describe("LUI-0: the card", () => {
  const card = (c: BrowseCard = CARD) => box(browseCardHtml(c)).querySelector<HTMLElement>('.cx-browse__card')!;

  it("is an aside named for its subject, the still as its hero under a shade, the title over it", () => {
    const c = card();
    expect(c.tagName).toBe('ASIDE');
    expect(c.getAttribute('aria-label')).toBe('Match on Frostfire');
    const hero = c.querySelector('.cx-browse__hero')!;
    expect(hero.classList.contains('has-still')).toBe(true);
    const img = hero.querySelector<HTMLImageElement>(':scope > img')!;
    expect(img.getAttribute('src')).toBe('/api/maps/MP1/still.png');
    expect(img.getAttribute('alt')).toBe('Frostfire');
    expect(img.dataset['mapStill']).toBe('MP1');
    expect(hero.querySelector('.cx-browse__shade')).not.toBeNull();
    expect(hero.querySelector('h2.cx-tv-hero')!.textContent).toBe('Frostfire');
    expect(hero.querySelector('.cx-browse__herotext .cx-tv-cap')!.textContent).toBe('Demolition');
  });

  it("a hero with no picture says the still alt words in its place; none given, no picture slot", () => {
    const guide = card({ ...CARD, still: { src: null, alt: 'Desert Glory' } }).querySelector('.cx-browse__hero')!;
    expect(guide.classList.contains('has-still')).toBe(false);
    expect(guide.querySelector('img')).toBeNull();
    expect(guide.querySelector('.cx-browse__guide')!.textContent).toBe('Desert Glory');
    const bare = card({ label: 'L', title: 'T' }).querySelector('.cx-browse__hero')!;
    expect(bare.querySelector('.cx-browse__guide')).toBeNull();
    expect(bare.querySelector('h2')!.textContent).toBe('T');
  });

  it("the facts as a definition list in the type roles, an Ours fact marked", () => {
    const c = card();
    const dts = [...c.querySelectorAll('.cx-browse__facts > dt')];
    const dds = [...c.querySelectorAll('.cx-browse__facts > dd')];
    expect(dts.map((x) => x.firstChild!.textContent)).toEqual(['Rules', 'Length', 'Assists']);
    expect(dts.every((x) => x.classList.contains('cx-tv-cap'))).toBe(true);
    expect(dds.map((x) => x.firstChild!.textContent)).toEqual(['Classic', '16:30', '3']);
    expect(dds.every((x) => x.classList.contains('cx-tv-name'))).toBe(true);
    expect(dds[2]!.querySelector('.cx-ours')!.textContent).toBe(OURS_WORD);
    expect(dds[0]!.querySelector('.cx-ours')).toBeNull();
  });

  it("the actions with their buttons: the first the primary, a muted one says so, each a click for its act", () => {
    const acts = [...card().querySelectorAll<HTMLElement>('.cx-browse__actions > .cx-browse__action')];
    expect(acts.map((a) => a.textContent)).toEqual(['Watch', 'Share']);
    expect(acts[0]!.querySelector('.cx-btn--cross')).not.toBeNull();
    expect(acts[1]!.querySelector('.cx-btn--square')).not.toBeNull();
    expect(acts[0]!.classList.contains('is-primary')).toBe(true);
    expect(acts[1]!.classList.contains('is-primary')).toBe(false);
    expect(acts[1]!.getAttribute('aria-disabled')).toBe('true');
    expect(acts[0]!.tagName).toBe('BUTTON');
    expect(acts[0]!.dataset['act']).toBe('replay-watch');
    expect(acts[0]!.getAttribute('tabindex')).toBe('-1');
  });

  it("an action with no act is a plain line, not a control", () => {
    const a = card({ label: 'L', title: 'T', actions: [{ button: 'cross', label: 'Set as launch target' }] }).querySelector('.cx-browse__action')!;
    expect(a.tagName).toBe('SPAN');
    expect(a.hasAttribute('data-act')).toBe(false);
  });

  it("the screen part and the note go in the body, between the facts and the actions", () => {
    const c = card({ ...CARD, html: '<div class="mine">strip</div>', note: 'Not part of the original game.' });
    const body = [...c.querySelector('.cx-browse__body')!.children].map((x) => x.className);
    expect(body).toEqual(['cx-browse__facts', 'mine', 'cx-browse__note', 'cx-browse__actions']);
    expect(c.querySelector('.cx-browse__note')!.textContent).toBe('Not part of the original game.');
  });
});

describe("LUI-0: the tabs L1 / R1 step", () => {
  it("the shoulder hints at either end, each tab a click with its index, the current one marked", () => {
    const d = box(browseTabsHtml({ items: ['Mine', 'Profiles here'], current: 1, act: 'rptab', label: 'Replays' }));
    const nav = d.querySelector('nav.cx-browse__tabs')!;
    expect(nav.getAttribute('aria-label')).toBe('Replays');
    const hints = [...nav.querySelectorAll('.cx-browse__hint')];
    expect(hints).toHaveLength(2);
    expect(hints.every((h) => h.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(hints[0]!.textContent).toContain('L1');
    expect(hints[1]!.textContent).toContain('R1');
    const tabs = [...nav.querySelectorAll<HTMLElement>('.cx-browse__tab')];
    expect(tabs.map((t) => t.textContent)).toEqual(['Mine', 'Profiles here']);
    expect(tabs.map((t) => t.classList.contains('is-current'))).toEqual([false, true]);
    expect(tabs[1]!.getAttribute('aria-current')).toBe('true');
    expect(tabs[0]!.hasAttribute('aria-current')).toBe(false);
    expect(tabs.map((t) => t.dataset['act'])).toEqual(['rptab', 'rptab']);
    expect(tabs.map((t) => t.dataset['i'])).toEqual(['0', '1']);
  });

  it("the template draws the tabs above the list when asked", () => {
    const d = box(browseHtml(ROWS, { key: 'k', act: 'a', focus: 0, label: 'L', tabs: { items: ['A', 'B'], current: 0, act: 't', label: 'Tabs' } }));
    const main = d.querySelector('.cx-browse__main')!;
    expect([...main.children].map((c) => c.className)).toEqual(['cx-browse__tabs', 'cx-browse__list']);
  });
});

describe("LUI-0: the one empty / loading / error block", () => {
  it("no rows: the empty block stands in the list, with no row", () => {
    const d = box(browseHtml([], { key: 'k', act: 'a', focus: 0, label: 'L', state: { kind: 'empty', title: 'No matches yet', line: 'Play a match on this server to see it here.' } }));
    const list = d.querySelector('.cx-browse__list')!;
    expect(list.querySelector('.cx-browse__row')).toBeNull();
    const s = list.querySelector<HTMLElement>(':scope > .cx-state')!;
    expect(s.classList.contains('cx-state--empty')).toBe(true);
    expect(s.dataset['state']).toBe('empty');
    expect(s.querySelector('.cx-state__title')!.textContent).toBe('No matches yet');
    expect(s.querySelector('.cx-state__line')!.textContent).toBe('Play a match on this server to see it here.');
  });

  it("no rows and no words given: the empty block still stands, in plain words", () => {
    const s = box(browseHtml([], { key: 'k', act: 'a', focus: 0, label: 'L' })).querySelector<HTMLElement>('.cx-state')!;
    expect(s.dataset['state']).toBe('empty');
    expect(s.querySelector('.cx-state__title')!.textContent).toBe('Nothing to show yet');
  });

  it("loading is busy; an error names the button that tries again; each a status", () => {
    const loading = box(stateBlockHtml({ kind: 'loading', title: 'Reading your matches' })).firstElementChild as HTMLElement;
    expect(loading.classList.contains('cx-state--loading')).toBe(true);
    expect(loading.getAttribute('aria-busy')).toBe('true');
    expect(loading.getAttribute('role')).toBe('status');
    const err = box(stateBlockHtml({ kind: 'error', title: 'The server did not answer', line: 'It may be busy.', hint: { button: 'square', label: 'Try again' } })).firstElementChild as HTMLElement;
    expect(err.classList.contains('cx-state--error')).toBe(true);
    expect(err.hasAttribute('aria-busy')).toBe(false);
    expect(err.getAttribute('role')).toBe('status');
    const hint = err.querySelector('.cx-state__hint')!;
    expect(hint.querySelector('.cx-btn--square')).not.toBeNull();
    expect(hint.textContent).toBe('Try again');
  });

  it("a block with an act is a control for the pointer, out of the tab order; without one it is not", () => {
    const a = box(stateBlockHtml({ kind: 'error', title: 'T', act: 'retry' })).firstElementChild as HTMLElement;
    expect(a.tagName).toBe('BUTTON');
    expect(a.dataset['act']).toBe('retry');
    expect(a.getAttribute('tabindex')).toBe('-1');
    const b = box(stateBlockHtml({ kind: 'empty', title: 'T' })).firstElementChild as HTMLElement;
    expect(b.tagName).toBe('DIV');
    expect(b.hasAttribute('data-act')).toBe(false);
  });

  it("with rows, a block given stands after them, never a row", () => {
    const list = box(browseHtml(ROWS, { key: 'k', act: 'a', focus: 0, label: 'L', state: { kind: 'loading', title: 'Loading more' } })).querySelector('.cx-browse__list')!;
    expect([...list.children].map((c) => c.classList.contains('cx-state'))).toEqual([false, false, false, true]);
    expect(list.querySelector('.cx-state')!.hasAttribute('data-i')).toBe(false);
  });

  it("LUI-7: the screen own end part (a More line, a status row) stands after the rows, inside the list", () => {
    const after = '<button type="button" class="mine" data-more="idle">More</button>';
    const list = box(browseHtml(ROWS, { key: 'k', act: 'a', focus: 0, label: 'L', after })).querySelector('.cx-browse__list')!;
    expect([...list.children].map((c) => c.className)).toEqual([
      'cx-browse__row cx-focus-gold has-still is-focused', 'cx-browse__row cx-focus-gold has-still', 'cx-browse__row cx-focus-gold', 'mine',
    ]);
  });

  it("LUI-7: with no rows and an end part given, the part stands alone: no default empty block", () => {
    const list = box(browseHtml([], { key: 'k', act: 'a', focus: 0, label: 'L', after: '<div class="mine">Sign in</div>' })).querySelector('.cx-browse__list')!;
    expect([...list.children].map((c) => c.className)).toEqual(['mine']);
    expect(list.querySelector('.cx-state')).toBeNull();
  });

  it("escapes its words", () => {
    const s = box(stateBlockHtml({ kind: 'error', title: '<i>x</i>', line: '<b>y</b>' }));
    expect(s.querySelector('i, b')).toBeNull();
    expect(s.textContent).toContain('<i>x</i>');
  });
});

describe("LUI-0: the small parts", () => {
  it("a still: the picture with its key for the failed-still fallback, or its words", () => {
    const img = box(stillHtml({ src: '/s.png', alt: 'Map', key: 'MP2' }, 'cx-browse__still')).querySelector('.cx-browse__still > img')!;
    expect(img.getAttribute('data-map-still')).toBe('MP2');
    expect(img.getAttribute('loading')).toBe('lazy');
    const g = box(stillHtml({ src: null, alt: 'Map <x>' }, 'cx-browse__still')).querySelector('.cx-browse__still')!;
    expect(g.classList.contains('is-guide')).toBe(true);
    expect(g.textContent).toBe('Map <x>');
  });

  it("the Ours mark is one small word with its reason", () => {
    const m = box(oursHtml()).querySelector('.cx-ours')!;
    expect(m.textContent).toBe('Ours');
    expect(OURS_TITLE).not.toBe('');
    expect(m.getAttribute('title')).toBe(OURS_TITLE);
  });
});

describe("LUI-9: a map still asked by the map stem", () => {
  it("a stem the still route answers gives its picture and its key; a variant its own; anything else its words", () => {
    expect(browseMapStill('MP7', undefined, 'Frostfire')).toEqual({ src: '/api/maps/MP7/still.png', alt: 'Frostfire', key: 'MP7' });
    expect(browseMapStill('MP7', 'day', 'Frostfire (Day)')).toEqual({ src: '/api/maps/MP7/day/still.png', alt: 'Frostfire (Day)', key: 'MP7/day' });
    expect(browseMapStill(null, undefined, 'No map')).toEqual({ src: null, alt: 'No map' });
    expect(browseMapStill('blank:tiles', undefined, 'Blank floor')).toEqual({ src: null, alt: 'Blank floor' });
  });

  it("a still that failed to load in this page is drawn as its words from then on", () => {
    const img = document.createElement('img');
    img.setAttribute('data-map-still', 'MP98');
    document.body.append(img);
    expect(browseMapStill('MP98', undefined, 'Somewhere').src).not.toBeNull();
    img.dispatchEvent(new Event('error'));
    expect(browseMapStill('MP98', undefined, 'Somewhere')).toEqual({ src: null, alt: 'Somewhere' });
    img.remove();
  });
});

describe("LUI-9: a row index of its own", () => {
  it("a row given its index clicks with it (data-i), the focus still by its place in the list", () => {
    const rows: BrowseRow[] = [{ id: 'p1', title: 'HUSH', at: 2 }, { id: 'p2', title: 'Kilo', at: 3 }];
    const got = [...box(browseHtml(rows, { key: 'k', act: 'lbrow', focus: 1, label: 'L' })).querySelectorAll<HTMLElement>('.cx-browse__row')];
    expect(got.map((r) => r.dataset['i'])).toEqual(['2', '3']);
    expect(got.map((r) => r.classList.contains('is-focused'))).toEqual([false, true]);
  });
});
