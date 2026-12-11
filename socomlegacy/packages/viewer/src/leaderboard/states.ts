/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation): the sheet's states, one short line each -- the
 * loading skeleton (a podium and rows that shimmer, a status line for a reader), the empty board, the error with Retry,
 * and the stale chip (the data's age, from the answer's own `at`).
 */
import { button, el, hidden } from './dom';
import { iconEl } from '../site/glyphs';

/** The loading skeleton: three podium blocks and nine rows, hidden from a reader, who hears one status line. */
export function skeleton(): HTMLElement[] {
  const pod = hidden(el('div', 'lb-podium lb-skel-podium'));
  for (const p of [1, 2, 3]) pod.append(el('span', `lb-skel lb-skel-pod p${p}`));
  const rows = hidden(el('div', 'lb-rows lb-skel-rows'));
  for (let i = 0; i < 9; i++) {
    const r = el('div', 'lb-skel-row');
    for (const w of ['pos', 'nm', 'mv', 'w', 'l', 'wl']) {
      const s = el('span', `lb-skel lb-skel-${w}`);
      if (w === 'nm') s.style.width = `${40 + ((i * 37) % 45)}%`;
      r.append(s);
    }
    rows.append(r);
  }
  const line = el('p', 's2u-visually-hidden', 'Loading');
  line.setAttribute('role', 'status');
  return [pod, rows, line];
}

/** A state panel: its title, and an action when there is one. */
export function statePanel(title: string, action: { label: string; onClick: () => void; ghost?: boolean } | null, kind: 'empty' | 'error' = 'empty'): HTMLElement {
  const box = el('div', `sp-state sp-state--${kind}`);
  if (kind === 'error') box.setAttribute('role', 'alert');
  box.append(hidden(el('span', 'sp-state-mark', kind === 'error' ? '!' : '–')), el('h3', '', title));
  if (action) {
    const b = button(action.ghost ? 'sp-btn sp-btn--ghost' : 'sp-btn', action.onClick, action.label);
    box.append(b);
  }
  return box;
}

/** The stale chip: the launcher's alert mark, "As of 47 min ago", and Retry. */
export function staleChip(ageText: string, onRetry: () => void): HTMLElement {
  const box = el('div', 'lb-stale');
  box.setAttribute('role', 'status');
  const retry = button('sp-btn sp-btn--ghost', onRetry, 'Retry');
  box.append(iconEl(document, 'alert', 'sp-ico lb-stale-mark'), el('span', 'lb-stale-t', `As of ${ageText}`), retry);
  return box;
}
