// @vitest-environment jsdom
/**
 * LATER 1798 stage 2a (product track, OT.R53, a browser adaptation): the launcher's icons and PlayStation pad glyphs move
 * to one shared leaf (`src/site/glyphs.ts`) so the leaderboard can draw the same set (the owner, 2026-11-29 ~22:0xZ:
 * "continue to use the original icons"). The console's own strings must not move by a byte: the hash below is of
 * `console/icons.ts`' output taken BEFORE the move (41 icons, 4 face buttons). The DOM builders draw the same marks
 * without `innerHTML`.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as I from '../../src/console/icons';
import { FACE_BUTTONS, GLYPH, ICON_PATHS, iconEl, padButtonEl, dpadEl, shoulderEl, type FaceButton, type IconName } from '../../src/site/glyphs';

/** sha256 of the console's icon strings before 1798 stage 2a (origin/agent/next 9cd7475e51). */
const CONSOLE_ICONS_SHA256 = '2ebaf13904f71c4419c97ccde76e7d2a657a5d2fa0379c79e43169c7ead56c16';

describe('glyphs', () => {
  it('the console draws byte-identical icons, glyphs, D-pad and shoulders after the move', () => {
    // `keyboard` came after the move (LATER 3236), so it is no part of what the move had to keep.
    const names = (Object.keys(I.P) as I.IconName[]).filter((n) => n !== 'keyboard');
    const out = [...names.map((n) => I.ico(n)), ...names.map((n) => I.ico(n, 'x y')),
      ...(Object.keys(I.GLYPH) as I.FaceButton[]).map((k) => I.btn(k)), I.dpad('h'), I.dpad('v'),
      ...['L1', 'R1', 'L2', 'R2', 'L3'].map(I.shoulder), I.shoulders('L1 R1'), I.shoulders('L2 R2')].join('\n');
    expect(names.length).toBe(41);
    expect(createHash('sha256').update(out).digest('hex')).toBe(CONSOLE_ICONS_SHA256);
  });

  it('the console re-uses the shared data, not a copy', () => {
    expect(I.P).toBe(ICON_PATHS);
    expect(I.GLYPH).toBe(GLYPH);
    expect(FACE_BUTTONS).toEqual(['cross', 'circle', 'square', 'triangle']);
  });

  it('iconEl: an aria-hidden 24-unit svg carrying the same marks as the console', () => {
    for (const n of ['home', 'replay', 'eye'] as IconName[]) {
      const el = iconEl(document, n, 'lb-ico');
      expect(el.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(el.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(el.getAttribute('aria-hidden')).toBe('true');
      expect(el.getAttribute('class')).toBe('lb-ico');
      const ref = document.createElement('div');
      ref.innerHTML = I.ico(n);
      expect(el.innerHTML).toBe(ref.querySelector('svg')!.innerHTML);
    }
  });

  it('padButtonEl: the PlayStation face button, ring and mark, labelled for assistive tech by the caller', () => {
    for (const k of FACE_BUTTONS as FaceButton[]) {
      const el = padButtonEl(document, k);
      expect(el.dataset['glyph']).toBe(k);
      const svg = el.querySelector('svg')!;
      expect(svg.getAttribute('viewBox')).toBe('0 0 26 26');
      expect(svg.querySelector('circle')!.getAttribute('r')).toBe('11');
      expect(svg.querySelector('.g')).not.toBeNull();
    }
  });

  it('dpadEl lights the live pair; shoulderEl marks a trigger', () => {
    const h = dpadEl(document, 'h');
    expect([...h.querySelectorAll('path')].map((p) => p.getAttribute('class'))).toEqual(['off', 'off', 'on', 'on']);
    const v = dpadEl(document, 'v');
    expect([...v.querySelectorAll('path')].map((p) => p.getAttribute('class'))).toEqual(['on', 'on', 'off', 'off']);
    expect(shoulderEl(document, 'R1').textContent).toBe('R1');
    expect(shoulderEl(document, 'R1').classList.contains('is-trigger')).toBe(false);
    expect(shoulderEl(document, 'L2').classList.contains('is-trigger')).toBe(true);
  });
});
