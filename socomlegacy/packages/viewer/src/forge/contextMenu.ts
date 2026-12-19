/**
 * The Forge's right-click menus (the Forge's owner (crispy, OT.R112), 2026-12-18: "we need to support right click in the
 * app. First disable making right click open the browser context menu"). A browser adaptation (FG.R2: an editor's own
 * menus, no original): a body-level list at the pointer, drawn as the menu bar's lists are (`.fx-menubar-list`, its rows
 * `.fx-menubar-row`), one open at a time; a row's press, Escape, a press outside, the wheel or a resize closes it.
 */

/** A row: its words, its keys' label, its icon (markup), what it does; `enabled` greys it, `shown: false` leaves it out. */
export interface ContextRow {
  label: string;
  act: () => void;
  keys?: string;
  icon?: string;
  enabled?: () => boolean;
  shown?: boolean;
}
export type ContextEntry = ContextRow | 'rule';

/** The rows a menu draws: those not shown dropped, then every rule at either end or beside another. */
export function contextRows(rows: readonly ContextEntry[]): ContextEntry[] {
  const out: ContextEntry[] = [];
  for (const r of rows) {
    if (r === 'rule') { if (out.length && out[out.length - 1] !== 'rule') out.push(r); continue; }
    if (r.shown !== false) out.push(r);
  }
  while (out[out.length - 1] === 'rule') out.pop();
  return out;
}

let current: { list: HTMLElement; close: () => void } | null = null;

/** Whether a menu is open: a page's own Escape (its deselect) leaves the key to the menu then. */
export function contextMenuOpen(): boolean { return current !== null; }

/** The open menu closed (a page's teardown, a mode change). */
export function closeContextMenu(): void { current?.close(); }

/** A menu opened at the client point (x, y), kept on screen; null when no row is left to show. */
export function openContextMenu(doc: Document, x: number, y: number, rows: readonly ContextEntry[]): HTMLElement | null {
  closeContextMenu();
  const shown = contextRows(rows);
  if (!shown.length) return null;
  const list = doc.createElement('div');
  list.className = 'fx-menubar-list fx-menubar-floating fx-context-menu';
  list.setAttribute('role', 'menu');
  const win = doc.defaultView;
  const close = (): void => {
    if (current?.list !== list) return;
    current = null;
    list.remove();
    doc.removeEventListener('pointerdown', outside, true);
    (win ?? doc).removeEventListener('keydown', key as EventListener, true);
    doc.removeEventListener('wheel', outside, true);
    win?.removeEventListener('resize', close);
    win?.removeEventListener('blur', close);
  };
  const outside = (e: Event): void => { if (!list.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
  list.append(...shown.map((r) => {
    if (r === 'rule') { const hr = doc.createElement('div'); hr.className = 'fx-menubar-rule'; hr.setAttribute('role', 'separator'); return hr; }
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'fx-menubar-row';
    b.setAttribute('role', 'menuitem');
    b.disabled = r.enabled ? !r.enabled() : false;
    const words = doc.createElement('span');
    words.className = 'fx-menubar-label';
    words.textContent = r.label;
    if (r.icon) words.insertAdjacentHTML('afterbegin', r.icon);
    b.append(words);
    if (r.keys) { const k = doc.createElement('span'); k.className = 'fx-menubar-keys'; k.textContent = r.keys; b.append(k); }
    b.addEventListener('click', () => { close(); r.act(); });
    return b;
  }));
  // A right-click on the menu itself opens no other.
  list.addEventListener('contextmenu', (e) => e.preventDefault());
  doc.body.append(list);
  current = { list, close };
  const vw = doc.documentElement.clientWidth || win?.innerWidth || 0, vh = doc.documentElement.clientHeight || win?.innerHeight || 0;
  const left = vw ? Math.max(4, Math.min(x, vw - list.offsetWidth - 4)) : x;
  const top = vh ? Math.max(4, Math.min(y, vh - list.offsetHeight - 4)) : y;
  list.style.left = `${Math.round(left)}px`;
  list.style.top = `${Math.round(top)}px`;
  doc.addEventListener('pointerdown', outside, true);
  // On the window, capturing: the menu's Escape is heard before the page's own (which would clear the selection).
  (win ?? doc).addEventListener('keydown', key as EventListener, true);
  // The wheel, not a scroll: selecting a row may scroll its list into view, which must not shut the menu it opened.
  doc.addEventListener('wheel', outside, { capture: true, passive: true });
  win?.addEventListener('resize', close);
  win?.addEventListener('blur', close);
  (list.querySelector('button:not(:disabled)') as HTMLButtonElement | null)?.focus({ preventScroll: true });
  return list;
}

/** A text field keeps the browser's menu (its cut, copy, paste and spelling): the one place a right-click is the browser's. */
const TEXT_FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), textarea, [contenteditable=""], [contenteditable="true"]';

/** The browser's own right-click menu refused across the page, a text field's apart; its return lets go. */
export function preventBrowserMenu(doc: Document): () => void {
  const refuse = (e: MouseEvent): void => {
    const t = e.target as Element | null;
    if (t?.closest?.(TEXT_FIELD)) return;
    e.preventDefault();
  };
  doc.addEventListener('contextmenu', refuse);
  return () => doc.removeEventListener('contextmenu', refuse);
}
