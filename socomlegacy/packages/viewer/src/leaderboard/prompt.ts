/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation): the prompt bar fixed at the foot -- the launcher's
 * PlayStation glyphs (`../site/glyphs.ts`: the shoulders and the face buttons, the launcher's own set, never drawn here)
 * with what each does on this page, in stage 2a's grammar (`./focus.ts`): L1 / R1 the board, L2 / R2 the page, Triangle
 * the period, Square find, Cross open, Circle back. Each is a button that presses its pad button, so on a phone (the
 * stylesheet) the bar is the touch controls.
 */
import type { BoardButton } from './focus';
import { el } from './dom';
import { padButtonEl, shoulderEl, type FaceButton } from '../site/glyphs';

interface Press { btn: BoardButton; label: string; glyph: { shoulder: string } | { face: FaceButton }; touch: string }
/** The bar's groups: the buttons of each, and the one word under them. */
const GROUPS: readonly { word: string; presses: readonly Press[] }[] = [
  { word: 'Board', presses: [{ btn: 'l1', label: 'Previous board', glyph: { shoulder: 'L1' }, touch: '‹ Board' }, { btn: 'r1', label: 'Next board', glyph: { shoulder: 'R1' }, touch: 'Board ›' }] },
  { word: 'Page', presses: [{ btn: 'l2', label: 'Previous page', glyph: { shoulder: 'L2' }, touch: '‹ Page' }, { btn: 'r2', label: 'Next page', glyph: { shoulder: 'R2' }, touch: 'Page ›' }] },
  { word: 'Period', presses: [{ btn: 'triangle', label: 'Period', glyph: { face: 'triangle' }, touch: 'Period' }] },
  { word: 'Find', presses: [{ btn: 'square', label: 'Find', glyph: { face: 'square' }, touch: 'Find' }] },
  { word: 'Open', presses: [{ btn: 'cross', label: 'Open', glyph: { face: 'cross' }, touch: 'Open' }] },
  { word: 'Back', presses: [{ btn: 'circle', label: 'Back', glyph: { face: 'circle' }, touch: 'Back' }] },
];

/**
 * LATER 1894: Square's words for the board shown -- Sort on the Clans tab (it walks Score, W, W/L there: a player's find
 * is the players' boards'), Find on every other. The button presses Square either way; only its label and word change.
 */
export function promptSquare(bar: HTMLElement, clans: boolean): void {
  const word = clans ? 'Sort' : 'Find';
  const b = bar.querySelector<HTMLElement>('button[data-btn="square"]');
  b?.setAttribute('aria-label', word);
  const touch = b?.querySelector('.lb-pt');
  if (touch) touch.textContent = word;
  const label = bar.querySelector('.lb-pgp--find .lb-pl');
  if (label) label.textContent = word;
}

/** The bar; `onPress` is called with the pad button a click or a tap presses. */
export function prompt(onPress: (b: BoardButton) => void): HTMLElement {
  const bar = el('div', 'lb-prompt');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Controls');
  const pr = el('div', 'lb-pr');
  for (const g of GROUPS) {
    const group = el('div', `lb-pgp lb-pgp--${g.word.toLowerCase()}`);
    for (const p of g.presses) {
      const b = el('button', `lb-pb lb-pb--${p.btn}`);
      b.type = 'button';
      b.dataset['btn'] = p.btn;
      b.setAttribute('aria-label', p.label);
      b.append('shoulder' in p.glyph ? shoulderEl(document, p.glyph.shoulder, 'lb-shoulder') : padButtonEl(document, p.glyph.face, 'lb-pad'), el('span', 'lb-pt', p.touch));
      b.lastElementChild!.setAttribute('aria-hidden', 'true');
      b.addEventListener('click', () => onPress(p.btn));
      group.append(b);
    }
    const word = el('span', 'lb-pl', g.word);
    word.setAttribute('aria-hidden', 'true');
    group.append(word);
    pr.append(group);
  }
  bar.append(pr);
  return bar;
}
