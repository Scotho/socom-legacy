/**
 * The History panel (the Forge's owner, 2026-12-08: "can we add a history panel for all of our actions"; a browser adaptation,
 * FG.R2 -- the game has no editor): every step of the one history (`../history`) -- placements, fields, deletes, the
 * geometry's edits, selections, an agent's steps -- oldest at the top, the step shown now lit, the redo branch after it
 * dimmed, the rows striped. A click on a step goes back (or forward) to it, as that many Undos or Redos would, in one
 * restore.
 *
 * The scrubber over the list (2026-12-08: "add the scrubber"): a slider across every step; dragged, the map follows it
 * step by step, live -- each move applied once the restore before it has finished (a layout step rebuilds the
 * placements), the latest place wanted always the one taken next. Esc while scrubbing goes back to where the drag began.
 */
import type { HistoryListStep } from '../history';

export const HISTORY_PANEL = 'history';

export interface HistoryPanelDeps {
  /** The steps held, oldest first, and the index of the one shown now (`historyList`). */
  list: () => { steps: HistoryListStep[]; at: number };
  /** Go to step `i` (`historyMoveTo`, then the page's restore); `quiet`, no toast (the scrubber's moves). */
  jump: (i: number, quiet?: boolean) => void;
  /** A restore (or Play) under way: no step can be taken now. */
  busy: () => boolean;
}

export interface HistoryPanel { root: HTMLElement; refresh: () => void }

export function buildHistoryPanel(doc: Document, deps: HistoryPanelDeps): HistoryPanel {
  const root = doc.createElement('div');
  root.className = 'fx-history-panel';
  // The scrubber: its readout (the step under it), then the slider.
  const scrub = doc.createElement('div');
  scrub.className = 'fx-history-scrub';
  const readout = doc.createElement('div');
  readout.className = 'fx-history-readout';
  const count = doc.createElement('span');
  count.className = 'fx-history-count';
  const what = doc.createElement('span');
  what.className = 'fx-history-what';
  readout.append(count, what);
  const slider = doc.createElement('input');
  slider.type = 'range';
  slider.className = 'fx-range fx-history-slider';         // the page's own slider look, every theme
  slider.min = '0';
  slider.step = '1';
  slider.setAttribute('aria-label', 'Scrub the history');
  slider.title = 'Drag to step through the history live; let go to stay there, Esc to go back to where you started';
  scrub.append(readout, slider);
  const list = doc.createElement('ol');
  list.className = 'fx-history-list';
  list.setAttribute('aria-label', 'History');
  const empty = doc.createElement('p');
  empty.className = 'fx-history-empty';
  empty.textContent = 'No actions yet';
  root.append(scrub, list, empty);

  /** The step the scrubber asks for, not taken yet (null: none); where the drag began, for Esc. */
  let want: number | null = null;
  let dragFrom: number | null = null;
  let pumping = false;
  const win = doc.defaultView ?? globalThis;
  /** The step wanted taken as soon as no restore is under way; the latest asked wins. */
  const pump = (): void => {
    if (want === null) { pumping = false; return; }
    const { at } = deps.list();
    if (at === want) { want = null; pumping = false; refresh(); return; }
    if (!deps.busy()) deps.jump(want, true);
    win.requestAnimationFrame(pump);
  };
  const ask = (i: number): void => {
    want = i;
    if (!pumping) { pumping = true; win.requestAnimationFrame(pump); }
  };

  const readoutFor = (steps: HistoryListStep[], i: number): void => {
    count.textContent = `${i + 1} / ${steps.length}`;
    what.textContent = steps[i]?.caption ?? '';
  };
  slider.addEventListener('pointerdown', () => { if (dragFrom === null) dragFrom = deps.list().at; });
  slider.addEventListener('focus', () => { if (dragFrom === null) dragFrom = deps.list().at; });
  slider.addEventListener('input', () => {
    const i = Number(slider.value);
    readoutFor(deps.list().steps, i);
    ask(i);
  });
  // Let go (or a key's step done): the place stays; the next drag starts from it.
  slider.addEventListener('change', () => { dragFrom = null; });
  slider.addEventListener('blur', () => { dragFrom = null; });
  slider.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || dragFrom === null) return;
    e.preventDefault();
    e.stopPropagation();
    slider.value = String(dragFrom);
    readoutFor(deps.list().steps, dragFrom);
    ask(dragFrom);
    dragFrom = null;
    slider.blur();
  });

  let drawnKey = '';
  function refresh(): void {
    const { steps, at } = deps.list();
    // The scrubber follows the history unless a drag is still moving it.
    slider.max = String(Math.max(0, steps.length - 1));
    slider.disabled = steps.length < 2;
    if (want === null) { slider.value = String(at); readoutFor(steps, at); }
    // Drawn only when it changed: the page calls this after every step and selection.
    const key = `${at}|${steps.map((s) => s.caption).join('\u0001')}`;
    if (key === drawnKey) return;
    drawnKey = key;
    empty.hidden = steps.length > 1;
    const rows = steps.map((s, i) => {
      const li = doc.createElement('li');
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-history-step';
      if (i === at) { b.classList.add('is-current'); b.setAttribute('aria-current', 'step'); }
      if (i > at) b.classList.add('is-undone');
      if (s.meta.actor.kind === 'agent') b.classList.add('is-agent');
      const n = doc.createElement('span');
      n.className = 'fx-history-n';
      n.textContent = String(i + 1);
      const word = doc.createElement('span');
      word.className = 'fx-history-word';
      word.textContent = s.caption;
      b.append(n, word);
      b.title = i === at ? `${s.caption}: shown now` : i < at ? `${s.caption}: go back to here (${at - i} undo${at - i === 1 ? '' : 's'})` : `${s.caption}: go forward to here (${i - at} redo${i - at === 1 ? '' : 's'})`;
      b.addEventListener('click', () => { deps.jump(i); b.blur(); });
      li.append(b);
      return li;
    });
    list.replaceChildren(...rows);
    rows[at]?.scrollIntoView({ block: 'nearest' });
  }
  return { root, refresh };
}
