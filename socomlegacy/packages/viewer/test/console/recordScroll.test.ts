// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { keepRunInView, refitInView } from '../../src/console/render/frame';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import type { Adapters } from '../../src/console/state';
import { mountShell } from './shell';

/**
 * LUI-14, the render of 6885ac6167 at 1280x720 and 1920x1080: Down stopped on the last pad stop of the Service record
 * ("Maps played", a map), and the Loadouts section under it -- a head and a note, no pad stop -- stayed under the clip
 * (scrollTop 2945 of 3047). The mend, the launcher way and for every Browse list: when a row takes the focus, the run of
 * things no pad stop reaches around it (section heads, an empty, loading or error block, the replays end line), from the
 * row before to the row after, is brought into view with it -- the leading run, then the trailing run (it wins where both
 * cannot show), then the row last, so the row always shows. The last row takes the list to its end; the first row to its top. Notes are not made pad stops:
 * a stop that does nothing is a worse fault, and the launcher other read-only lists (the Replays end line, the server
 * news) keep their lines out of the pad order too.
 *
 * jsdom has no layout: a model scroll box -- children stacked at fixed heights, the box a fixed window over them, its
 * scrollTop clamped to 0..the end -- stands in for the page.
 */
const VIEW = 300;
function model(parts: readonly ('row' | 'head' | 'note')[], h = 80) {
  const box = document.createElement('div');
  let top = 0;
  Object.defineProperty(box, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (v: number) => { top = Math.max(0, Math.min(parts.length * h - VIEW, v)); },
  });
  box.getBoundingClientRect = () => ({ top: 0, bottom: VIEW, height: VIEW, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) });
  const kids = parts.map((kind, i) => {
    const el = document.createElement(kind === 'head' ? 'h2' : kind === 'row' ? 'button' : 'div');
    if (kind === 'row') { el.className = 'cx-browse__row'; el.setAttribute('data-fk', `record-rec-${i}`); }
    el.getBoundingClientRect = () => ({ top: i * h - top, bottom: (i + 1) * h - top, height: h, left: 0, right: 100, width: 100, x: 0, y: i * h - top, toJSON: () => ({}) });
    box.append(el);
    return el;
  });
  const max = parts.length * h - VIEW;
  return { box, kids, max, get top() { return top; }, set top(v: number) { box.scrollTop = v; } };
}

describe('LUI-14: a Browse row brings the run around it into view, never a stop that does nothing', () => {
  // the render: Player info (rows), ..., Maps played (a row), then Loadouts: a head and a note, no stop
  const PAGE = ['head', 'row', 'row', 'row', 'head', 'row', 'row', 'head', 'row', 'head', 'note'] as const;

  it('the last row focused takes the list to its end: the trailing head and note show', () => {
    const m = model(PAGE);
    m.top = m.max - 200;
    keepRunInView(m.box, m.kids[8]!);
    expect(m.top).toBe(m.max);
  });

  it('the first row focused takes the list to its top: the first section head shows', () => {
    const m = model(PAGE);
    m.top = m.max;
    keepRunInView(m.box, m.kids[1]!);
    expect(m.top).toBe(0);
  });

  it('a section with only a note between two rows is brought into view with the row next to it, either way', () => {
    // rows, then a section of a head and a note, then rows: the note sits between two stops
    const parts = ['head', 'row', 'row', 'head', 'note', 'row', 'row', 'row', 'row'] as const;
    const down = model(parts);
    down.top = 0;
    keepRunInView(down.box, down.kids[5]!);                                // Down from row 2 to row 5: the run above it shows
    expect(down.kids[3]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(down.kids[5]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(VIEW);
    const up = model(parts);
    up.top = up.max;
    keepRunInView(up.box, up.kids[2]!);                                    // Up from row 5 to row 2: the run below it shows
    expect(up.kids[2]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(up.kids[4]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(VIEW);
  });

  it('a run taller than the view never hides the row itself', () => {
    const m = model(['row', 'note', 'note', 'note', 'note', 'note', 'row']);
    m.top = 0;
    keepRunInView(m.box, m.kids[6]!);
    const r = m.kids[6]!.getBoundingClientRect();
    expect([r.top >= 0, r.bottom <= VIEW]).toEqual([true, true]);
  });
});

/**
 * LUI-14 on RAIL-FOLLOWUP (the merge of 93e18d4bfd): one path decides where a focused row scrolls (`keepRowInView`), and
 * the run rule is inside it, so every trigger takes it -- a move, a new press, and a re-fit with no draw (`refitInView`:
 * a resize, a late font). On the Service record, the last row focused: the list at its end (the Loadouts head and its
 * note shown); a font shift moves it, a re-fit brings the end back. The wheel rule kept: a scroll the wheel gave is kept
 * by a draw that is no press. The rig: the list box at 100..400 px, its children (heads, rows, the block) every 60 px.
 */
describe('LUI-14 with RAIL-FOLLOWUP: the record last row keeps the list end on a re-fit; the wheel scroll is kept', () => {
  let page: ConsolePage | null = null;
  afterEach(() => { page?.dispose(); page = null; vi.restoreAllMocks(); });
  const TOP = 100, BOX = 300, STEP = 60, H = 56;

  it('last row focused: at the end; a font shift then refitInView: at the end again; a wheel then a draw with no press: kept', () => {
    mountShell(document);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const r = (top: number, h: number): DOMRect => ({ top, bottom: top + h, height: h, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
      if (this.matches('#stage .cx-browse__list')) return r(TOP, BOX);
      const box = this.parentElement;
      if (box?.matches('#stage .cx-browse__list')) return r(TOP + STEP * [...box.children].indexOf(this) - box.scrollTop, H);
      return r(0, 0);
    });
    const view = { kind: 'signed-in', name: 'testtango01', rank: null, record: { kind: 'ok', clan: 'None', friends: 1, ignored: 0, ladder: 'Posted', note: null, rows: [{ label: 'SCORE:', value: '120' }, { label: 'KILLS:', value: '9' }] }, loadouts: { kind: 'ok', missions: [] } };
    const A: Adapters = sampleAdapters();
    A.profile = {
      open: () => {}, record: () => view, standing: () => null, retry: () => {}, locked: () => null, follow: () => {},
      personas: () => ({ kind: 'unreadable', line: '' }), editor: () => ({ kind: 'gone' }),
    } as unknown as NonNullable<Adapters['profile']>;
    const ctl = (page = bootConsole(document, window, A, { keymap: true })).ctl;
    ctl.doAct('record');
    ctl.S.input = 'pad';
    ctl.S.pf.rec = 4;                                                     // Ladder: the last row, the Loadouts head and note under it
    ctl.render();
    expect(document.documentElement.dataset['input']).toBe('pad');
    const box = document.querySelector<HTMLElement>('#stage .cx-browse__list')!;
    const kids = [...box.children];
    expect(kids[kids.length - 1]!.hasAttribute('data-state'), 'the list ends on the Loadouts note').toBe(true);
    const end = STEP * (kids.length - 1) + H - BOX;
    expect(box.scrollTop, 'the last row takes the list to its end').toBe(end);
    box.scrollTop = 0;                                                    // a late font shifted the list
    refitInView(document);
    expect(box.scrollTop, 'a re-fit brings the end back, the note shown').toBe(end);
    box.scrollTop = 40;                                                   // the wheel
    ctl.render();                                                         // a draw that is no press (an adapter update)
    expect(box.scrollTop, 'the wheel scroll is kept').toBe(40);
  });
});
