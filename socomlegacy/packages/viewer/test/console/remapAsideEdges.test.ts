// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { keepAsideEdges } from '../../src/console/render/options';

/**
 * LATER 2026 (a) (product track; a browser adaptation, OT.R28): the Button mapping's help panel is bounded by the side
 * column above the footer legend (`../../src/console/console.css`, the LATER 2026 (a) block): the panel gives way first and
 * scrolls its own text, as Options' description panel does (LR-22 R2); the drawing shrinks only past the panel's floor. So it marks
 * the edge its text can still scroll toward (`data-more`), which the sheet fades -- the same `keepAsideEdges` the frame runs
 * at each draw (`../../src/console/render/frame.ts`). jsdom has no layout: the scroll metrics are stubbed, as
 * `./lr22Pass3.test.ts` stubs Options'. The layout itself is `../../e2e/buttonMapping.spec.ts`'s (a rendered browser run).
 */
describe('LATER 2026 (a): keepAsideEdges marks the Button mapping\'s help panel too', () => {
  it('the remap aside gets data-more from its scroll metrics, and loses it where the text fits', () => {
    document.body.innerHTML = '<div id="stage"><section class="cx-screen cx-remap" data-key="remap"><div class="cx-remap__side"><aside class="cx-aside"></aside></div></section></div>';
    const aside = document.querySelector<HTMLElement>('.cx-aside')!;
    let room = 60;
    Object.defineProperty(aside, 'scrollHeight', { configurable: true, get: () => 100 + room });
    Object.defineProperty(aside, 'clientHeight', { configurable: true, get: () => 100 });
    keepAsideEdges(document);
    expect(aside.dataset['more']).toBe('end');
    aside.scrollTop = 30;
    aside.dispatchEvent(new Event('scroll'));
    expect(aside.dataset['more']).toBe('start end');
    room = 0;
    aside.scrollTop = 0;
    keepAsideEdges(document);
    expect(aside.hasAttribute('data-more')).toBe(false);
  });

  it('Options\' aside is still marked beside it (one call marks every screen\'s panel on the stage)', () => {
    document.body.innerHTML = '<div id="stage"><section data-key="options"><aside class="cx-aside" id="o"></aside></section>'
      + '<section data-key="remap"><aside class="cx-aside" id="r"></aside></section></div>';
    for (const id of ['o', 'r']) {
      const el = document.getElementById(id)!;
      Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 150 });
      Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 100 });
    }
    keepAsideEdges(document);
    expect(document.getElementById('o')!.dataset['more']).toBe('end');
    expect(document.getElementById('r')!.dataset['more']).toBe('end');
  });
});
