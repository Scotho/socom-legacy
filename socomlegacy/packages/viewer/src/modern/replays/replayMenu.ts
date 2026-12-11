import type { TransportAction } from './transport';

/**
 * LUI-17 (RB.R9; the launcher submenus plan, `docs/plans/2026-12-09-launcher-submenus.md`, "The replay pad map": "START
 * held, the replay menu (speed, Names, Share, Keys, Match report)"). A browser adaptation with no original -- SOCOM II
 * plays no recording back. The launcher's Watch opens it by START held (`../../console/grammar.ts`, through the handle,
 * `../../console/adapters/replays.ts`); while it is open the console's D-pad walks its items alone, Cross presses one,
 * Circle or START closes it, and the framed world reads nothing of the pad.
 *
 * Its items drive the viewer's own controls, found by their hooks in the viewer's box at each press (never copies of
 * them): the speed by the transport's own act (`act`, its `slower` / `faster`), Share and Include time by their buttons
 * (`data-share`, `data-share-time`), Keys by the keys list's opener (`data-keys-open`). An item is drawn only where its
 * control is (a viewer with no Share draws no Share). Not drawn, there being nothing to drive: Names (the viewer has no
 * names control) and Match report (the plan's LUI-19, not built). Share and Keys close the menu, so what they open is
 * seen; the speed keeps it open, its value said beside the two steps.
 */
export interface ReplayMenu {
  readonly el: HTMLElement;
  isOpen(): boolean;
  /** Opens it, its items drawn for the viewer as it is now; the focus on the first. */
  open(): void;
  /** Closes it (hidden: the walk and Tab pass it). */
  close(): void;
}

export interface ReplayMenuHost {
  /** The viewer's box now (`[data-viewer]`), or null. */
  root(): HTMLElement | null;
  /** A transport act, as its control runs it. */
  act(a: TransportAction): void;
  /** The focus to put on an item (the console's ring with it). */
  focus(el: HTMLElement): void;
  /** The menu closed (by an item, or by `close`): the host puts the focus back where it was before the menu. */
  closed(): void;
}

/** One item: its hook, its words, and what its press does (true: the menu closes after it). */
interface Item { id: string; words: string; press(): boolean }

export function mountReplayMenu(doc: Document, host: ReplayMenuHost): ReplayMenu {
  const el = doc.createElement('div');
  el.className = 'cx-replay-menu';
  el.dataset['replayMenu'] = '';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Replay menu');
  el.hidden = true;
  const title = doc.createElement('p');
  title.className = 'cx-replay-menu__title';
  title.textContent = 'Replay menu';
  const speed = doc.createElement('p');
  speed.className = 'cx-replay-menu__speed';
  speed.dataset['menuSpeed'] = '';
  const list = doc.createElement('div');
  list.className = 'cx-replay-menu__items';
  el.append(title, speed, list);

  const control = (sel: string): HTMLElement | null => host.root()?.querySelector<HTMLElement>(sel) ?? null;
  const sayRate = (): void => {
    const rate = control('[data-speed]')?.textContent ?? '';
    speed.textContent = rate === '' ? '' : `Speed ${rate}`;
  };
  const items = (): Item[] => {
    const out: Item[] = [
      { id: 'slower', words: 'Slower', press: () => { host.act('slower'); sayRate(); return false; } },
      { id: 'faster', words: 'Faster', press: () => { host.act('faster'); sayRate(); return false; } },
    ];
    const share = control('button[data-share]');
    if (share) out.push({ id: 'share', words: 'Share', press: () => { share.click(); return true; } });
    const time = control('button[data-share-time]');
    if (time) {
      const on = time.getAttribute('aria-pressed') === 'true';
      out.push({ id: 'share-time', words: on ? 'Include time: on' : 'Include time: off', press: () => { time.click(); draw(); return false; } });
    }
    const keys = control('button[data-keys-open]');
    if (keys) out.push({ id: 'keys', words: 'Keys', press: () => { keys.click(); return true; } });
    return out;
  };
  let open = false;
  /** The items drawn for the viewer as it is now; the focus kept on the same item where it was on one. */
  function draw(): void {
    const at = (doc.activeElement as HTMLElement | null)?.dataset?.['menuItem'] ?? null;
    list.replaceChildren(...items().map((it) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'cx-replay-menu__item';
      b.dataset['menuItem'] = it.id;
      b.textContent = it.words;
      b.addEventListener('mousedown', (e) => { e.preventDefault(); });   // a mouse press leaves the focus where it was
      b.addEventListener('click', () => { if (it.press()) close(); });
      return b;
    }));
    sayRate();
    const again = at === null ? null : list.querySelector<HTMLElement>(`[data-menu-item="${at}"]`);
    if (again) host.focus(again);
  }
  function close(): void {
    if (!open) return;
    open = false;
    el.hidden = true;
    host.closed();
  }
  return {
    el,
    isOpen: () => open,
    open(): void {
      open = true;
      el.hidden = false;
      draw();
      const first = list.querySelector<HTMLElement>('[data-menu-item]');
      if (first) host.focus(first);
    },
    close,
  };
}
