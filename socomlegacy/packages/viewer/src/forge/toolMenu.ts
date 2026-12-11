/**
 * A tool button that opens a list of tools (the Forge's owner (OT.R112), 2026-12-03: "compact all these tools", then "Move all the
 * types into a dropdown for their section"; a browser adaptation, FG.R2: an editor's toolbar, no original): its picture,
 * its name and a caret; the list a body-level popup (the toolbar scrolls and would clip it) of the tools themselves --
 * each the same button as before, so its keys, its greying, its tooltip and its drag stay. A choice closes it.
 * `data-command-menu`: a list of commands, not a picker, so it goes with them into the viewport's bar (`./page`).
 */
export interface ToolMenu {
  btn: HTMLButtonElement;
  items: HTMLButtonElement[];
  close: () => void;
  /** Its button shown while one of its tools is, pressable while one of those is. */
  draw: (locked?: boolean) => void;
}

const open = new Set<ToolMenu>();

/**
 * Every open tool list closed, its two document listeners with it (LATER 2197, OT.R207: nothing of the Forge's left on the
 * document once its page is torn down; `./page` teardown calls it).
 */
export function closeToolMenus(): void { for (const m of [...open]) m.close(); }

export function toolMenu(doc: Document, o: { id: string; picture: string; label: string; title: string; items: HTMLButtonElement[] }): ToolMenu {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'fx-tool fx-tool-menu';
  btn.dataset['commandMenu'] = o.id;
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = o.picture;
  const word = doc.createElement('span');
  word.textContent = o.label;
  const caret = doc.createElement('span');
  caret.className = 'fx-climb-caret';
  caret.textContent = '▾';
  btn.append(word, caret);
  btn.title = o.title;
  const list = doc.createElement('div');
  list.className = 'fx-tool-popup fx-tool-menu-list';
  list.setAttribute('role', 'menu');
  list.setAttribute('aria-label', o.label);
  list.hidden = true;
  const outside = (e: PointerEvent): void => { if (!list.contains(e.target as Node) && !btn.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); btn.focus(); } };
  function close(): void {
    if (list.hidden) return;
    list.hidden = true;
    open.delete(menu);
    btn.setAttribute('aria-expanded', 'false');
    doc.removeEventListener('pointerdown', outside, true);
    doc.removeEventListener('keydown', key, true);
  }
  const show = (): void => {
    for (const m of [...open]) m.close();
    list.hidden = false;
    open.add(menu);
    const r = btn.getBoundingClientRect();
    const vw = doc.documentElement.clientWidth, vh = doc.documentElement.clientHeight;
    list.style.left = `${Math.max(8, Math.min(r.left, vw - list.offsetWidth - 8))}px`;
    // Under the button, or over it where there is no room (the viewport's bar at its bottom).
    const below = r.bottom + 6;
    list.style.top = `${below + list.offsetHeight > vh - 8 ? Math.max(8, r.top - 6 - list.offsetHeight) : below}px`;
    btn.setAttribute('aria-expanded', 'true');
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('keydown', key, true);
  };
  for (const b of o.items) {
    b.classList.add('fx-tool-menu-item');
    b.setAttribute('role', 'menuitem');
    b.addEventListener('click', () => close());
    // A drag out of the list (a tool dragged into the viewport): the list out of the way.
    b.addEventListener('dragstart', () => close());
  }
  list.append(...o.items);
  doc.body.append(list);
  btn.addEventListener('click', () => { if (list.hidden) show(); else close(); btn.blur(); });
  const menu: ToolMenu = {
    btn, items: o.items, close,
    draw: (locked = false) => {
      const shown = o.items.filter((b) => !b.hidden);
      btn.hidden = !shown.length;
      btn.disabled = locked || !shown.some((b) => !b.disabled);
      if (btn.hidden || btn.disabled) close();
    },
  };
  return menu;
}
