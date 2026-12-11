// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { refitInView } from '../../src/console/render/frame';
import { scrollServerCard } from '../../src/console/render/server';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, serverItems, type Adapters } from '../../src/console/state';
import { mountShell } from './shell';

/**
 * LATER 2350 meets LUI-6 (the close review of the merged launcher; PRODUCT track, a browser adaptation). LATER 2350 (3)
 * made a new pad press bring the focused row back into view even where the focus did not move; on Server status a long
 * announcement is read by pad that way -- Down and R2 scroll the card body (`scrollServerCard`) and the focus stays -- so
 * the draw after each step forced the announcement back to its top and a pad could never read past its first screen.
 * Now: a press consumed by a scroll of the card is no press for that rule, and a focused element taller than its box
 * that still shows in it is being read, so neither a press nor a re-fit (`refitInView`) moves it. Focus arriving fresh
 * still brings an element to its top (a tall one) or to the nearest edge (a short one).
 * The real draw (`bootConsole`, its `render`), not a mock; jsdom has no layout, so the geometry is stubbed: the card body
 * is a 297px box at 100, its content `CONTENT` px tall, the announcement `ANN_H` px tall from `ANN_AT` px down it.
 */
const BOX_TOP = 100;
let BOX_H = 297;
let ANN_AT = 150, ANN_H = 1000, EXTRA = 0;
/** The readout as its own scroller (the short landscape rule, `console.css` max-height 550px): its full height; null: none. */
let READOUT: number | null = null;
const content = (): number => ANN_AT + ANN_H + EXTRA;
let page: ConsolePage | null = null;
const size = { w: window.innerWidth, h: window.innerHeight };
const rect = (top: number, h: number): DOMRect => ({ top, bottom: top + h, left: 0, right: 400, width: 400, height: h, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
const body = (): HTMLElement => document.querySelector<HTMLElement>('#stage [data-key="server-card-body"]')!;
const OK = { universe: { kind: 'ok', name: 'US East', users: 12, max: 400, description: '', news: ['Double XP this weekend.'] }, announcement: { kind: 'ok', text: 'Welcome back, operators.' } } as const;

beforeEach(() => {
  localStorage.clear();
  mountShell(document);
  BOX_H = 297; ANN_AT = 150; ANN_H = 1000; EXTRA = 0; READOUT = null;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('[data-key="server-card-body"]')) return rect(BOX_TOP, BOX_H);
    if (this.matches('[data-card="announcement"]')) return rect(BOX_TOP + ANN_AT - body().scrollTop, ANN_H);
    return rect(0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.matches('[data-card="announcement"]')) return ANN_H;     // its box: no room of its own unless READOUT
    return this.matches('[data-key="server-card-body"]') ? BOX_H : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.matches('[data-card="announcement"]')) return READOUT ?? ANN_H;
    return this.matches('[data-key="server-card-body"]') ? content() : 0;
  });
});
afterEach(() => {
  page?.dispose(); page = null;
  vi.restoreAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: size.w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: size.h });
  localStorage.clear();
});

/** Server status drawn in pad mode with the announcement focused (its stop after the verbs). */
function onAnnouncement(): { page: ConsolePage; at: number } {
  const A = sampleAdapters() as Adapters;
  A.server = { ...A.server, news: () => OK as unknown as ReturnType<NonNullable<Adapters['server']['news']>>, loadNews: () => { /* read */ }, universeLine: () => null };
  page = bootConsole(document, window, A, { keymap: true });
  const S = page.ctl.S;
  S.input = 'pad';
  S.cat = CATS.findIndex((c) => c.id === 'online');
  S.screen = 'server';
  const at = serverItems(page.ctl.A).length;
  S.sv.row = at;
  page.render();
  return { page, at };
}
const focusedIsAnnouncement = (): boolean => document.querySelector('#stage .is-focused')?.matches('[data-card="announcement"]') ?? false;

describe('LATER 2350 with LUI-6: a long announcement is read whole by pad on the real draw', () => {
  it('focus arriving shows its top; Down three times scrolls the card a step each time and the draw keeps it', () => {
    const { page: p } = onAnnouncement();
    expect(focusedIsAnnouncement()).toBe(true);
    expect(body().scrollTop).toBe(ANN_AT);                             // its top at the box top (the tall rule)
    const step = Math.floor(BOX_H * 0.75);
    let was = body().scrollTop;
    for (let k = 1; k <= 3; k++) {
      p.ctl.press('down');
      expect(body().scrollTop, `Down ${k}`).toBe(was + step);
      expect(focusedIsAnnouncement()).toBe(true);
      p.render();                                                      // a draw with no press keeps it too
      expect(body().scrollTop, `Down ${k}, redrawn`).toBe(was + step);
      was = body().scrollTop;
    }
  });

  it('at the end Down moves nothing and snaps nothing back; Up comes back a step', () => {
    const { page: p } = onAnnouncement();
    const max = content() - BOX_H;
    for (let k = 0; k < 6; k++) p.ctl.press('down');
    expect(body().scrollTop).toBe(max);
    p.ctl.press('down');                                               // the end: no scroll, the focus stays, nothing yanked
    expect(body().scrollTop).toBe(max);
    expect(focusedIsAnnouncement()).toBe(true);
    p.ctl.press('up');
    expect(body().scrollTop).toBe(max - Math.floor(BOX_H * 0.75));
  });

  it('Up at the card top moves the focus to the last verb; Down again brings the announcement fresh to its top', () => {
    const { page: p, at } = onAnnouncement();
    p.ctl.press('down');
    for (let k = 0; k < 8 && p.ctl.S.sv.row === at; k++) p.ctl.press('up');
    expect(p.ctl.S.sv.row).toBe(at - 1);
    expect(body().scrollTop).toBe(0);
    p.ctl.press('down');
    expect(p.ctl.S.sv.row).toBe(at);
    expect(body().scrollTop, 'a fresh focus: the top of the tall one').toBe(ANN_AT);
  });

  it('a re-fit (refitInView) with the long announcement scrolled keeps the reader place, a new scale too', () => {
    const { page: p } = onAnnouncement();
    p.ctl.press('down');
    p.ctl.press('down');
    const kept = body().scrollTop;
    expect(kept).toBeGreaterThan(ANN_AT);
    refitInView(document);
    expect(body().scrollTop).toBe(kept);
    document.documentElement.style.fontSize = '14px';                  // a resize that changed the scale, with no draw
    refitInView(document);
    expect(body().scrollTop).toBe(kept);
  });

  it('a short announcement low in a card that overflows: Up scrolls the card up and is not snapped back, then leaves', () => {
    ANN_AT = 500; ANN_H = 100;                                         // the content 600 in a 297 box: the card scrolls
    const { page: p, at } = onAnnouncement();
    expect(body().scrollTop, 'a fresh focus: the nearest edge').toBe(content() - BOX_H);
    p.ctl.press('up');
    expect(body().scrollTop).toBe(content() - BOX_H - Math.floor(BOX_H * 0.75));
    expect(p.ctl.S.sv.row).toBe(at);
    p.ctl.press('up');
    expect(body().scrollTop).toBe(0);
    p.ctl.press('up');
    expect(p.ctl.S.sv.row, 'the card top reached: Up moves on').toBe(at - 1);
  });
});

/**
 * The 844x390 render (the short landscape rule, `console.css` `@media (max-height: 550px) and (orientation: landscape)`:
 * every `.cx-readout` max-height 100%, overflow-y auto): the announcement is its own 65px scroll box over 1053px of text,
 * the card body has a little room below it. Was: Down scrolled only the body, so by pad only the first 65px were read.
 */
describe('LATER 2350 with LUI-6 at the short landscape rule: the readout is read first, then the card body', () => {
  const ann = (): HTMLElement => document.querySelector<HTMLElement>('#stage [data-card="announcement"]')!;
  const short = (): { page: ConsolePage; at: number } => { ANN_AT = 200; ANN_H = 65; EXTRA = 100; READOUT = 1053; return onAnnouncement(); };
  const STEP = Math.floor(65 * 0.75), READ_MAX = 1053 - 65, BODY_MAX = 200 + 65 + 100 - BOX_H;

  it('Down steps the readout to its end, the body keeping still; then the body, the next press; then falls through', () => {
    const { page: p, at } = short();
    expect(body().scrollTop, 'the readout in view as it is').toBe(0);
    let was = ann().scrollTop;
    while (was < READ_MAX) {
      p.ctl.press('down');
      expect(ann().scrollTop, 'a readout step').toBe(Math.min(READ_MAX, was + STEP));
      expect(body().scrollTop).toBe(0);
      p.render();                                                      // a draw with no press keeps both
      expect(ann().scrollTop).toBe(Math.min(READ_MAX, was + STEP));
      was = ann().scrollTop;
    }
    p.ctl.press('down');                                               // the readout at its end: the body, this press
    expect(ann().scrollTop).toBe(READ_MAX);
    expect(body().scrollTop).toBe(BODY_MAX);
    p.ctl.press('down');                                               // both at their ends: nothing moves, nothing snaps
    expect([ann().scrollTop, body().scrollTop]).toEqual([READ_MAX, BODY_MAX]);
    expect(p.ctl.S.sv.row).toBe(at);
    refitInView(document);                                             // a re-fit keeps both
    expect([ann().scrollTop, body().scrollTop]).toEqual([READ_MAX, BODY_MAX]);
  });

  it('Up reverses: the readout back to its top first, then the body, then the focus leaves to the row above', () => {
    const { page: p, at } = short();
    while (ann().scrollTop < READ_MAX || body().scrollTop < BODY_MAX) p.ctl.press('down');
    let was = ann().scrollTop;
    while (was > 0) {
      p.ctl.press('up');
      expect(ann().scrollTop).toBe(Math.max(0, was - STEP));
      expect(body().scrollTop, 'the body waits for the readout top').toBe(BODY_MAX);
      was = ann().scrollTop;
    }
    p.ctl.press('up');
    expect(body().scrollTop).toBe(0);
    expect(p.ctl.S.sv.row).toBe(at);
    p.ctl.press('up');
    expect(p.ctl.S.sv.row, 'both at their tops: Up moves on').toBe(at - 1);
  });

  it('the readout scrolled: a draw with no press and a re-fit keep it, a new scale too', () => {
    const { page: p } = short();
    p.ctl.press('down');
    p.ctl.press('down');
    const kept = ann().scrollTop;
    expect(kept).toBe(2 * STEP);
    p.render();
    expect(ann().scrollTop).toBe(kept);
    refitInView(document);
    document.documentElement.style.fontSize = '14px';
    refitInView(document);
    expect(ann().scrollTop).toBe(kept);
    expect(body().scrollTop).toBe(0);
  });
});

/**
 * The 844x390 render at d9f93d9eed: past the readout end every Down flipped the drawer body by 1 px (105, 104, 105 ...).
 * The body there is the readout's own height with one pixel of room: the press that moved the body to its max was noted
 * (no keep), but the next Down moved nothing, so it was a new press with no note, and its forced keep put the readout's
 * top back at the body top (`keepInView`, the top edge): 104; the next Down had room again. The model: a 65px body at
 * 100, the readout 65px from 104px down it, one pixel below it.
 */
describe('LATER 2350 with LUI-6: past the readout end the card body rests at its end, no flip', () => {
  const ann = (): HTMLElement => document.querySelector<HTMLElement>('#stage [data-card="announcement"]')!;
  const onePixel = (): { page: ConsolePage; at: number } => { BOX_H = 65; ANN_AT = 104; ANN_H = 65; EXTRA = 1; READOUT = 1053; return onAnnouncement(); };

  it('Down at the readout end takes the body to its max; ten more Downs leave both at rest and the card answers no move', () => {
    const { page: p, at } = onePixel();
    expect(body().scrollTop, 'the readout brought to the body foot').toBe(104);
    while (ann().scrollTop < 1053 - 65) p.ctl.press('down');
    expect(body().scrollTop).toBe(104);
    p.ctl.press('down');                                               // the hand-over: the body its one pixel
    expect(body().scrollTop).toBe(105);
    for (let k = 1; k <= 10; k++) {
      p.ctl.press('down');
      expect([ann().scrollTop, body().scrollTop], `Down ${k} past the end`).toEqual([1053 - 65, 105]);
      expect(p.ctl.S.sv.row).toBe(at);
    }
    expect(scrollServerCard(document, 1), 'at both ends the card answers no move').toBe(false);
    p.render();
    expect(body().scrollTop).toBe(105);
  });
});
