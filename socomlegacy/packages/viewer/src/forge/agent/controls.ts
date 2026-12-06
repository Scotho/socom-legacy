import { ForgeAgentError } from './api';

/**
 * A browser adaptation (FG.R2: the game has no editor; an agent instrument, no original): the editor's own controls as an
 * agent reads and works them -- the toolbar's tools (Select, Paint, Sample, Scatter, the AI map's brushes, the placing
 * menus), the viewport's palette, and the Tool panel's Mode and Tool Properties (brush size and strength, scatter
 * settings, Create's shape, Clip and Mirror, Vertex Paint's colour, the Collision layer's surface, the AI map's kind and
 * size). Each is found where the page drew it and worked as a hand works it: a button pressed, a field set and its
 * `input` and `change` heard, so the control's own code runs. Nothing here is a setting of its own.
 */

/** The page's control areas an agent reads: their roots, by name. */
export type AgentControlRoots = Readonly<Record<string, HTMLElement>>;

export type AgentControlKind = 'button' | 'toggle' | 'checkbox' | 'radio' | 'number' | 'range' | 'text' | 'color' | 'select';

export interface AgentControl {
  /** What `editor.control` names it by: area / section / label (a `#n` where two read the same). */
  key: string;
  area: string;
  section: string;
  label: string;
  kind: AgentControlKind;
  value?: string | number | boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  /** A toggle button's or a menu tool's pressed state. */
  pressed?: boolean;
  disabled: boolean;
}

/** The popup lists a toolbar menu keeps hidden until opened: their items are the toolbar's tools all the same (`../toolMenu`). */
const MENU_LIST_CLASS = 'fx-tool-menu-list';
const CONTROL_SELECTOR = 'button, input, select';
/** The words an agent reads at most of a label (a button's long title is cut at its first sentence). */
const LABEL_MAX = 80;

const words = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const firstSentence = (s: string): string => { const t = words(s); const i = t.search(/[.:;(]/); return (i > 0 ? t.slice(0, i) : t).slice(0, LABEL_MAX).trim(); };

/** Whether `el` is drawn: no ancestor under `root` hidden, a toolbar menu's closed list aside. */
function shown(el: HTMLElement, root: HTMLElement): boolean {
  for (let n: HTMLElement | null = el; n && n !== root.parentElement; n = n.parentElement) {
    if (n.hidden && !n.classList.contains(MENU_LIST_CLASS)) return false;
    if (n.style?.display === 'none') return false;
  }
  return true;
}

/** The words a person reads for control `el`: its aria label, its label, its row's caption, its text, its title. */
function labelOf(el: HTMLElement): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return firstSentence(aria);
  if (el.id) {
    const lab = el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lab?.textContent) return firstSentence(lab.textContent);
  }
  const wrap = el.closest('label');
  if (wrap && words(wrap.textContent)) return firstSentence(wrap.textContent ?? '');
  if (el instanceof HTMLButtonElement && words(el.textContent)) return firstSentence(el.textContent ?? '');
  // A property row's caption: the first cell before the control, as the rows draw them.
  const row = el.parentElement;
  if (row) {
    for (const c of Array.from(row.children)) {
      if (c === el || c.contains(el)) break;
      const t = words(c.textContent);
      if (t) return firstSentence(t);
    }
    const prev = row.previousElementSibling;
    if (prev && !prev.querySelector(CONTROL_SELECTOR) && words(prev.textContent)) return firstSentence(prev.textContent ?? '');
  }
  if (el.title) return firstSentence(el.title);
  if (el instanceof HTMLInputElement && el.placeholder) return firstSentence(el.placeholder);
  return el.getAttribute('name') ?? el.dataset['tool'] ?? el.dataset['commandMenu'] ?? el.tagName.toLowerCase();
}

/** The heading a control stands under: its tool's name, its group's label, its fold's summary, else its area. */
function sectionOf(el: HTMLElement, area: string): string {
  const tool = el.closest('[data-tool-name]')?.getAttribute('data-tool-name');
  if (tool) return words(tool);
  const group = el.closest('[role="group"][aria-label], [role="menu"][aria-label], nav[aria-label]');
  if (group) return firstSentence(group.getAttribute('aria-label') ?? '');
  const summary = el.closest('details')?.querySelector(':scope > summary');
  if (summary) return firstSentence(summary.textContent ?? '');
  return area;
}

function kindOf(el: Element): AgentControlKind | null {
  if (el instanceof HTMLSelectElement) return 'select';
  if (el instanceof HTMLButtonElement) return el.hasAttribute('aria-pressed') || el.hasAttribute('aria-selected') ? 'toggle' : 'button';
  if (el instanceof HTMLInputElement) {
    switch (el.type) {
      case 'checkbox': return 'checkbox';
      case 'radio': return 'radio';
      case 'number': return 'number';
      case 'range': return 'range';
      case 'color': return 'color';
      case 'text': case 'search': case '': return 'text';
      default: return null;                                       // a file chooser, a hidden field: no agent's
    }
  }
  return null;
}

const num = (s: string): number | undefined => (s === '' || !Number.isFinite(Number(s)) ? undefined : Number(s));

function describe(el: HTMLElement, kind: AgentControlKind): Omit<AgentControl, 'key' | 'area' | 'section' | 'label'> {
  const disabled = (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true' || !!el.closest('[inert]');
  if (el instanceof HTMLSelectElement) {
    return { kind, value: el.value, options: Array.from(el.options).map((o) => ({ value: o.value, label: words(o.textContent) })), disabled };
  }
  if (el instanceof HTMLInputElement) {
    if (kind === 'checkbox' || kind === 'radio') return { kind, value: el.checked, disabled };
    if (kind === 'number' || kind === 'range') {
      return { kind, value: num(el.value) ?? el.value, ...(num(el.min) !== undefined ? { min: num(el.min)! } : {}), ...(num(el.max) !== undefined ? { max: num(el.max)! } : {}), ...(num(el.step) !== undefined ? { step: num(el.step)! } : {}), disabled };
    }
    return { kind, value: el.value, disabled };
  }
  // A toggle's state, a menu item's, or a tab's (the paint tools' Select / Paint / Sample: aria-selected, `../paintTools`).
  const pressed = el.getAttribute('aria-pressed') ?? el.getAttribute('aria-checked') ?? el.getAttribute('aria-selected');
  const on = pressed !== null ? pressed === 'true' : ['is-active', 'active', 'is-on'].some((c) => el.classList.contains(c)) ? true : undefined;
  return { kind, ...(on !== undefined ? { pressed: on } : {}), disabled };
}

/** Every control drawn in `roots` now (`area` names one root only), each keyed as `editor.control` takes it. */
export function readControls(roots: AgentControlRoots, area?: string): { control: AgentControl; el: HTMLElement }[] {
  const out: { control: AgentControl; el: HTMLElement }[] = [];
  const seen = new Set<Element>(), keys = new Map<string, number>();
  for (const [name, root] of Object.entries(roots)) {
    if (area && name !== area) continue;
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR))) {
      if (seen.has(el) || !shown(el, root)) continue;
      const kind = kindOf(el);
      if (!kind) continue;
      seen.add(el);
      const section = sectionOf(el, name), label = labelOf(el);
      const base = `${name}/${section}/${label}`.toLowerCase();
      const n = (keys.get(base) ?? 0) + 1;
      keys.set(base, n);
      out.push({ el, control: { key: n === 1 ? base : `${base}#${n}`, area: name, section, label, ...describe(el, kind) } });
    }
  }
  return out;
}

/** The control `key` names: its exact key, else the one control whose key ends with it (a label alone where it is one). */
export function findControl(roots: AgentControlRoots, key: string): { control: AgentControl; el: HTMLElement } {
  const all = readControls(roots);
  const k = key.toLowerCase().trim();
  const exact = all.find((c) => c.control.key === k);
  if (exact) return exact;
  const tail = all.filter((c) => c.control.key.endsWith(`/${k}`) || c.control.label.toLowerCase() === k);
  if (tail.length === 1) return tail[0]!;
  if (tail.length > 1) throw new ForgeAgentError('AMBIGUOUS', `"${key}" names ${tail.length} controls: ${tail.slice(0, 8).map((c) => c.control.key).join(', ')}`);
  throw new ForgeAgentError('NOT_FOUND', `No control "${key}" is drawn now (editor.controls lists them; a tool's settings show while it is on)`);
}

const fire = (el: HTMLElement, type: string): void => { el.dispatchEvent(new Event(type, { bubbles: true })); };

/**
 * Control `key` worked as a hand works it: a button pressed (a toggle only where `value` differs from its state), a box
 * ticked, a field or a list set and its `input` then `change` heard. Answers the control as it reads after.
 */
export function workControl(roots: AgentControlRoots, key: string, value?: string | number | boolean): AgentControl {
  const { control, el } = findControl(roots, key);
  if (control.disabled) throw new ForgeAgentError('REFUSED', `${control.key} is greyed out now`);
  switch (control.kind) {
    case 'button':
      el.click();
      break;
    case 'toggle':
      if (value === undefined || Boolean(value) !== control.pressed) el.click();
      break;
    case 'checkbox': case 'radio': {
      const want = value === undefined ? (control.kind === 'radio' ? true : !control.value) : Boolean(value);
      if (want !== control.value) el.click();                    // its click ticks it and fires input and change, as a hand's
      break;
    }
    case 'select': {
      if (value === undefined) throw new ForgeAgentError('INVALID_ARGUMENT', `${control.key} is a list: give value (one of ${(control.options ?? []).map((o) => o.value).join(', ')})`);
      const s = el as HTMLSelectElement;
      const want = String(value);
      const opt = Array.from(s.options).find((o) => o.value === want) ?? Array.from(s.options).find((o) => words(o.textContent).toLowerCase() === want.toLowerCase());
      if (!opt) throw new ForgeAgentError('INVALID_ARGUMENT', `${control.key} has no option ${want}: ${(control.options ?? []).map((o) => o.value).join(', ')}`);
      s.value = opt.value;
      fire(s, 'input'); fire(s, 'change');
      break;
    }
    default: {
      if (value === undefined) throw new ForgeAgentError('INVALID_ARGUMENT', `${control.key} is a field: give value`);
      const i = el as HTMLInputElement;
      if ((control.kind === 'number' || control.kind === 'range') && !Number.isFinite(Number(value))) throw new ForgeAgentError('INVALID_ARGUMENT', `${control.key} takes a number`);
      i.focus();
      i.value = String(value);
      fire(i, 'input'); fire(i, 'change');
      i.blur();
      break;
    }
  }
  return { ...control, ...describe(el, control.kind) };
}
