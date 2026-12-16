/**
 * The Forge's one tooltip (the Forge's owner (OT.R112), 2026-12-02: "for all the tooltips across the app, split it into three sections.
 * Title/Main header (1 line + Bold), Short description (1 line), Shortcut (1 line)"; a browser adaptation, the game has
 * no editor). Every control keeps its `title` as written -- the words, the keys after ` · ` (`./page` `key`,
 * `./geometry/editor` `withKeys`) -- and this draws it in place of the browser's: its name, bold; its words; its keys --
 * each whole, never cut (2026-12-13: "they should show the full text in the tooltip"). The `title` is lifted off while the pointer is on it (so the browser's own does not show too) and
 * put back after -- and every `title` of what it sits in with it (2026-12-16: "When I hover inset start item, it shows two
 * tooltips ... make sure through the entire app we don't show multiple tooltips"): with the field's own lifted, the
 * browser drew its row's. An asset tile's own preview (`./assetTooltip`) is its one tooltip: its titles lifted the same.
 */

export interface TipParts { title: string; description: string; shortcut: string }

/** A segment that is a key or a pad's button, not words: "Q", "Ctrl+Z", "Shift+I", "F2", "Del", "pad △", "pad hold SELECT". */
const KEYISH = /^(?:pad\b.*|(?:(?:Ctrl|Alt|Shift|Cmd|Meta|⌘|⌥|⇧)\s*\+\s*)*(?:[A-Za-z0-9]|F\d{1,2}|Num(?:pad)?\s?\S+|Space|Tab|Esc|Escape|Enter|Return|Delete|Del|Backspace|Home|End|Page ?Up|Page ?Down|Insert|[←-↓]|Arrow\w+|[[\]\-=,./;'`\\+])(?:\s*(?:\/|or|,)\s*.+)?)$/;
/** A key in brackets inside the words: "Inset (Shift+I) the selected faces". */
const BRACKET_KEY = /\s\(((?:(?:Ctrl|Alt|Shift)\+)*(?:[A-Z0-9]|F\d{1,2}|Numpad [+\-−]|Backspace|Delete|Del|Enter|Esc))\)/;

/** The first clause of some words: up to a colon, a dash, or a sentence's end. */
const firstClause = (s: string): string => s.split(/:\s|\s--\s|\s—\s|(?<=[.!?])\s/)[0]!.trim();

/**
 * A `title` split in three: its keys (the trailing ` · ` segments that are keys, else a bracketed key in its words), its
 * name (`label`, the control's own visible words or aria-label, where short; else its words' first clause) and its
 * words (what is left, whole).
 */
export function tipParts(text: string, label = ''): TipParts {
  const segs = text.split(' · ').map((x) => x.trim()).filter(Boolean);
  const keys: string[] = [];
  while (segs.length > 1 && KEYISH.test(segs[segs.length - 1]!)) keys.unshift(segs.pop()!);
  let words = segs.join(' · ');
  const bracket = BRACKET_KEY.exec(words);
  if (bracket) { keys.push(bracket[1]!); words = words.replace(BRACKET_KEY, ''); }
  const name = label.trim().replace(/\s+/g, ' ');
  let title = name && name.length <= 40 ? name : firstClause(words);
  let rest = words;
  // The words without the name they start with ("Extrude: ...", "Undo · ...").
  const lead = rest.toLowerCase().startsWith(title.toLowerCase()) ? rest.slice(title.length) : rest;
  rest = lead === rest ? rest : lead.replace(/^\s*(?:[:,·\-—]|--)?\s*/, '');
  if (!name && rest === words) rest = words.slice(title.length).replace(/^\s*(?:[:,·\-—]|--)?\s*/, '');
  // Its words whole (2026-12-13: "they should show the full text in the tooltip"; `.fx-tip-desc`).
  let description = rest.trim();
  if (description.toLowerCase() === title.toLowerCase()) description = '';
  if (!title) { title = description; description = ''; }
  return { title, description, shortcut: keys.join(' · ') };
}

/** The hover's wait before a tooltip shows, and none while one is already showing (a browser adaptation's own values). */
const TIP_DELAY_MS = 450;
const TIP_GAP_PX = 8;

/** A control's own short words for its tooltip's name: its aria-label, else its visible text. */
function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  const text = (el as HTMLElement).innerText ?? el.textContent ?? '';
  return text.trim().split('\n')[0] ?? '';
}

const installed = new WeakSet<Document>();

/** The tooltip on `doc` (once a document): every `[title]` under `root`'s `body` drawn in three lines. Returns its undo. */
export function installTooltips(doc: Document): () => void {
  if (installed.has(doc)) return () => undefined;
  installed.add(doc);
  const tip = doc.createElement('div');
  tip.className = 'fx-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  const head = doc.createElement('div'); head.className = 'fx-tip-title';
  const desc = doc.createElement('div'); desc.className = 'fx-tip-desc';
  const keys = doc.createElement('div'); keys.className = 'fx-tip-keys';
  tip.append(head, desc, keys);
  doc.body.append(tip);
  let owner: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const lifted = (el: HTMLElement): string => el.dataset['fxTip'] ?? '';
  const putBack = (el: HTMLElement): void => {
    const t = el.dataset['fxTip'];
    delete el.dataset['fxTip'];
    if (t !== undefined && !el.hasAttribute('title')) el.setAttribute('title', t);
  };
  /** The titles of what the owner sits in, held off while it is the owner (`data-fx-tip-held`), so the browser draws none. */
  let held: HTMLElement[] = [];
  const holdAbove = (el: HTMLElement): void => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const t = a.getAttribute('title');
      if (t === null) continue;
      a.dataset['fxTipHeld'] = t;
      a.removeAttribute('title');
      held.push(a);
    }
  };
  const releaseAbove = (): void => {
    for (const a of held) {
      const t = a.dataset['fxTipHeld'];
      delete a.dataset['fxTipHeld'];
      if (t !== undefined && !a.hasAttribute('title')) a.setAttribute('title', t);
    }
    held = [];
  };
  const hide = (): void => {
    if (timer) { clearTimeout(timer); timer = null; }
    tip.hidden = true;
    if (owner) { putBack(owner); owner = null; }
    releaseAbove();
  };
  const show = (el: HTMLElement): void => {
    const p = tipParts(lifted(el), labelOf(el));
    if (!p.title && !p.description && !p.shortcut) return;
    if (!tip.isConnected) doc.body.append(tip);                // a page that emptied its body since
    head.textContent = p.title; head.hidden = !p.title;
    desc.textContent = p.description; desc.hidden = !p.description;
    // Words written as lines are a list (2026-12-13: "right most of the info is clipped off. Make sure the tooltip shows
    // all the modes"): drawn whole, a line each, not cut at two (`.fx-tip.is-list`).
    tip.classList.toggle('is-list', p.description.includes('\n'));
    keys.textContent = p.shortcut; keys.hidden = !p.shortcut;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const vw = doc.documentElement.clientWidth, vh = doc.documentElement.clientHeight;
    let top = r.bottom + TIP_GAP_PX;
    if (top + h > vh - 4) top = Math.max(4, r.top - TIP_GAP_PX - h);
    const left = Math.min(Math.max(4, r.left + r.width / 2 - w / 2), vw - w - 4);
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  };
  const onOver = (e: Event): void => {
    const target = e.target instanceof Element ? e.target : null;
    // Every titled control, a dropdown's own options included (the Forge's owner (OT.R112), 2026-12-02: "do it for all the dropdowns in
    // the app"); a tile's own preview tooltip (`./assetTooltip`) is its own.
    // Its owner found by its lifted title too (`data-fx-tip`): the pointer moving onto a button's icon or label inside
    // it is still on that button, whose `title` is lifted off while it is shown.
    // A held title (`data-fx-tip-held`) is still its element's: the pointer moving out of a field onto its row's label.
    const el = target?.closest<HTMLElement>('[title], [data-fx-tip], [data-fx-tip-held]') ?? null;
    if (el === owner) {
      // Its words changed while shown (a tool's title redrawn): taken again, the browser's own kept off.
      if (el && el.hasAttribute('title')) { el.dataset['fxTip'] = el.title; el.removeAttribute('title'); if (!tip.hidden) show(el); }
      return;
    }
    const showing = !tip.hidden;
    hide();                                                    // the last owner's titles, and those above it, put back
    const words = el?.getAttribute('title') || el?.dataset['fxTip'] || '';
    if (!el || !words) return;
    owner = el;
    el.dataset['fxTip'] = words;
    el.removeAttribute('title');                               // the browser's own tooltip not drawn too
    holdAbove(el);                                             // nor one of what it sits in
    if (el.closest('[data-asset]')) return;                    // a tile's preview its one tooltip
    if (showing) show(el);
    else timer = setTimeout(() => { timer = null; if (owner === el && el.isConnected) show(el); }, TIP_DELAY_MS);
  };
  const onOut = (e: Event): void => {
    const to = (e as PointerEvent).relatedTarget;
    if (owner && to instanceof Node && owner.contains(to)) return;
    hide();
  };
  doc.addEventListener('pointerover', onOver, true);
  doc.addEventListener('pointerout', onOut, true);
  doc.addEventListener('pointerdown', hide, true);
  doc.addEventListener('keydown', hide, true);
  doc.addEventListener('wheel', hide, { capture: true, passive: true });
  return () => {
    hide();
    doc.removeEventListener('pointerover', onOver, true);
    doc.removeEventListener('pointerout', onOut, true);
    doc.removeEventListener('pointerdown', hide, true);
    doc.removeEventListener('keydown', hide, true);
    doc.removeEventListener('wheel', hide, { capture: true } as EventListenerOptions);
    tip.remove();
    installed.delete(doc);
  };
}
