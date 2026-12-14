import type { MenuItem } from '../padMenu';
import { pageSettings } from '../../pageStore';
import { scrubNumber, type ScrubDetail } from '../scrub';
import { builtPanel, forgeEl, optionWithNote, revealRow, type ForgePanel } from '../shell/panel';
import { openStepMenu, STEP_COMMAND, STEP_FAMILY, stepMenuOpen, closeStepMenu, stepWords } from './stepMenu';

/**
 * FUI-1 (a browser adaptation, FG.R2): the Inspector, below the Outliner in the right dock. Its markup is the page's as
 * it was (`.fx-inspector`, `.fx-fields`, `.fx-field`, `.fx-num`, `.fx-lock`); the page's closure keeps wiring the fields.
 * FUI-22 (D2, a browser adaptation): the dock's one section style (`.fx-section`), the selection's sticky head (its name
 * and kind) and the dock's one stepper control (`.fx-stepper`) for its numbers.
 * The transform rows (a browser adaptation, FG.R2): position, rotation and scale, each three fields in the axis order
 * X, Y, Z -- so the axis chip's colour is the axis (pitch turns about X, yaw about Y, roll about Z) -- and a reset at the
 * row's end, hidden until the page finds the row off its default. Every field scrubs (`../scrub`): drag left or right to
 * change it, click to type. Pitch, roll and scale are drawn here and the page wires them (FX-9): a single piece's own,
 * each edit one step, its value on the record's lattice (`creator-contracts` `PoseRow`, `../transformStubs`). FN-4: a
 * piece's pitch, yaw and roll are one turn relative to its parent's, in whole degrees; its scale its own size.
 */
export interface InspectorDom {
  body: HTMLDivElement;
  /** FUI-22 (D2): the selection's head, sticky at the top of the dock's scroll -- its name and its kind. */
  head: HTMLDivElement;
  name: HTMLDivElement;
  kind: HTMLSpanElement;
  fields: HTMLDivElement;
  x: HTMLInputElement;
  y: HTMLInputElement;
  z: HTMLInputElement;
  pitch: HTMLInputElement;
  yaw: HTMLInputElement;
  roll: HTMLInputElement;
  sx: HTMLInputElement;
  sy: HTMLInputElement;
  sz: HTMLInputElement;
  /** Each row's reset to its default (position 0, rotation 0, scale 1): hidden until the page shows it. */
  resetPosition: HTMLButtonElement;
  resetRotation: HTMLButtonElement;
  resetScale: HTMLButtonElement;
  /** The selection's eye (the Forge's owner (crispy, OT.R112), 2026-11-24): its nodes off or on at the map's load, as the Outliner's eye. */
  vis: HTMLButtonElement;
  /** The selection's own record, read only, under the transform (`showInspectorData`); hidden with none. */
  data: HTMLDListElement;
}

/** `resetIcon`: the reset button's SVG markup (the page's icon set); none, the button reads "↺". */
export function buildInspector(doc: Document, resetIcon = ''): InspectorDom {
  const body = forgeEl(doc, 'div', 'fx-inspector fx-section');
  const head = forgeEl(doc, 'div', 'fx-inspect-head');
  const name = forgeEl(doc, 'div', 'fx-inspect-name', '');
  const kind = forgeEl(doc, 'span', 'fx-inspect-kind');
  head.append(name, kind);
  /**
   * A field: `label` its name (kept on `data-label`), `chip` the short word beside it, `aria` what a reader hears,
   * `rate` its scrub's change a pixel and `digits` the decimals a scrubbed value keeps.
   */
  const field = (label: string, chip: string, aria: string, step = '1', rate = 1, digits = 0): HTMLInputElement => {
    const i = forgeEl(doc, 'input', 'fx-num fx-stepper');
    i.type = 'number';
    i.step = step;
    i.dataset['label'] = label;
    i.dataset['chip'] = chip;
    i.setAttribute('aria-label', aria);
    i.title = `${aria} · drag to change, click to type`;
    scrubNumber(i, { rate, digits });
    return i;
  };
  const x = field('X', 'X', 'Position X'), y = field('Y', 'Y', 'Position Y'), z = field('Z', 'Z', 'Position Z');
  const pitch = field('Pitch', 'P', 'Pitch (°, about X)'), yaw = field('Yaw', 'Y', 'Yaw (°, about Y)'), roll = field('Roll', 'R', 'Roll (°, about Z)');
  const sx = field('Scale X', 'X', 'Scale X', '0.1', 0.01, 3), sy = field('Scale Y', 'Y', 'Scale Y', '0.1', 0.01, 3), sz = field('Scale Z', 'Z', 'Scale Z', '0.1', 0.01, 3);
  const fields = forgeEl(doc, 'div', 'fx-fields');
  /** A row's field by its axis (its place in the row: X, Y, Z), named so the sheet colours it by name, never by position. */
  const fieldLabel = (input: HTMLInputElement, i: number): HTMLLabelElement => {
    const label = forgeEl(doc, 'label', `fx-field fx-field--${'xyz'[i] ?? 'x'}`);
    label.append(forgeEl(doc, 'span', '', input.dataset['chip'] ?? ''), input);
    return label;
  };
  const resetButton = (what: string): HTMLButtonElement => {
    const b = forgeEl(doc, 'button', 'fx-field-reset');
    b.type = 'button';
    if (resetIcon) b.innerHTML = resetIcon; else b.textContent = '↺';
    b.setAttribute('aria-label', `Reset ${what}`);
    b.title = `Reset ${what}`;
    b.hidden = true;
    return b;
  };
  const row = (caption: string, cls: string, inputs: readonly HTMLInputElement[], reset: HTMLButtonElement): void => {
    // The caption leads its row, on one line with its three fields; the row's reset ends it.
    const r = forgeEl(doc, 'div', `fx-field-row ${cls}`);
    r.append(forgeEl(doc, 'div', 'fx-field-caption', caption), ...inputs.map(fieldLabel), reset);
    fields.append(r);
  };
  const resetPosition = resetButton('position'), resetRotation = resetButton('rotation'), resetScale = resetButton('scale');
  row('Position', 'fx-position-fields', [x, y, z], resetPosition);
  row('Rotation °', 'fx-rotation-fields', [pitch, yaw, roll], resetRotation);
  row('Scale', 'fx-scale-fields', [sx, sy, sz], resetScale);
  const vis = forgeEl(doc, 'button', 'fx-lock fx-lock-icon fx-vis-icon', '');
  vis.type = 'button';
  vis.hidden = true;
  const data = forgeEl(doc, 'dl', 'fx-inspect-data');
  data.hidden = true;
  /**
   * Two folding sections (the owner, 2026-11-11: "the transform section, and Properties section, I want to be able to
   * collapse them"): Transform (position, rotation and scale), Properties (the selection's own fields and its
   * record). Each one's open state kept in this browser; Properties drawn only while the selection has some.
   */
  const section = (id: string, title: string, ...content: HTMLElement[]): HTMLDetailsElement => {
    const d = forgeEl(doc, 'details', 'fx-fold fx-inspect-section');   // the dock's one section look (`.fx-fold`)
    d.dataset['inspectSection'] = id;
    const s = forgeEl(doc, 'summary', 'fx-inspect-section-title', title);
    d.append(s, ...content);
    const key = `forge.inspector.${id}.open`;
    // Through the page's store (ours, FC2: `pageStore.test.ts` holds every storage read of the viewer to it); the names
    // as first written. A store that cannot be reached reads null (open) and keeps the fold for the session only.
    d.open = pageSettings.get(key) !== '0';
    d.addEventListener('toggle', () => { pageSettings.set(key, d.open ? '1' : '0'); });
    return d;
  };
  // The eye in the head, after the name, the kind at its right (no lock: the Forge's owner (OT.R112), 2026-12-02, "remove the whole
  // locking/lock mechanism and icon").
  name.after(vis);
  body.append(head, section('transform', 'Transform', fields), section('properties', 'Properties', data));
  return { body, head, name, kind, fields, x, y, z, pitch, yaw, roll, sx, sy, sz, resetPosition, resetRotation, resetScale, vis, data };
}

/** A data row's value: a number to three places, a list of numbers on one line, anything else as text. */
const dataValue = (v: unknown): string =>
  typeof v === 'number' ? String(Math.round(v * 1000) / 1000)
    : Array.isArray(v) ? `[${v.map(dataValue).join(', ')}]` : String(v);
/** Lists this long, or longer, of numbers alone read on one line; any other list row by row. */
const isNumberList = (v: unknown): boolean => Array.isArray(v) && v.every((n) => typeof n === 'number');

/**
 * A record as the Inspector's Data rows (a browser adaptation, FG.R2): each field by its name, a nested one by its path
 * (`rect.minX`, `sites.0.team`), a list of numbers on one row; no function, no undefined. Read only, every field shown.
 */
export function dataRows(value: unknown, prefix = '', depth = 0): [string, string][] {
  if (value === null || value === undefined) return [];
  if (typeof value !== 'object' || isNumberList(value) || depth > 5) return prefix ? [[prefix, dataValue(value)]] : [];
  const out: [string, string][] = [];
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value as Record<string, unknown>);
  for (const [k, v] of entries) {
    if (v === undefined || typeof v === 'function') continue;
    out.push(...dataRows(v, prefix ? `${prefix}.${k}` : k, depth + 1));
  }
  return out;
}

/**
 * A field of the selection the layout keeps, editable in the Data list (a browser adaptation, FG.R2): its words, its
 * widget and its value; `covers` the read-only rows it stands for (left out); `set` the edit, on a change (Enter or
 * leaving the field), never on each key.
 */
export interface InspectorEditor {
  label: string;
  /**
   * `button`: a press, no value of its own -- its `value` the button's words, `set(true)` the press. `xyz`: a point's
   * place, `value` its `[x, y, z]`, drawn as the Transform's Position row (three axis fields, each scrubbed), `set` given
   * all three.
   */
  kind: 'text' | 'number' | 'select' | 'check' | 'button' | 'xyz';
  value: string | number | boolean | readonly number[];
  /**
   * Each `[value, label, greyed?, group?, note?]`: a greyed one listed, not choosable; a `note` set at its row's right (a
   * map's count, `optionWithNote`); one with a `group` under that header (an
   * `<optgroup>`, as the asset browser's map list draws Across maps, Multiplayer, Campaign), in the order the groups first
   * come. One with none stands before them.
   */
  options?: readonly (readonly [string, string, boolean?, string?, string?])[];
  covers?: readonly string[];
  title?: string;
  disabled?: boolean;
  set(value: string | number | boolean | readonly number[]): void;
  /** An `xyz` field's live preview while one of its fields is scrubbed: the point as it would be; null puts it back. */
  previewPoint?(value: readonly [number, number, number] | null): void;
  /**
   * A number field's live preview while it is scrubbed (`../scrub`; a browser adaptation, FG.R2): the scene follows each
   * value with no edit made; null puts it back as it was (Escape, or just before the release's one edit, `set`).
   */
  preview?(value: number | null): void;
  /**
   * An asset tile dropped on the row (the Forge's owner (crispy, OT.R112), 2026-11-13: "drag and drop assets from the asset browser into the
   * inspector ... automatically adjust the source"; a browser adaptation): `accepts` while a tile is dragged over it,
   * `take` on its drop.
   */
  drop?: { accepts(): boolean; take(): void };
  /**
   * A small button at the select's right (the Forge's owner (crispy, OT.R112), 2026-11-13: "a small button to the right that when clicked opens a
   * mini popup asset browser filtered to that item type"): its icon's markup, its tooltip, and its press (`anchor` the
   * button, where the popup opens).
   */
  browse?: { icon: string; title: string; disabled?: boolean; open(anchor: HTMLElement): void };
  /**
   * A second small button after `browse` (the Forge's owner (crispy, OT.R112), 2026-11-14: "an icon next to the asset browser popup button"): a
   * preview of the row's asset -- its icon, its tooltip, whether its preview shows now (`on`, drawn pressed), its press.
   */
  peek?: { icon: string; title: string; on: boolean; open(anchor: HTMLElement): void };
  /** Whose row it is (the selection's reference): a row with a drop or a browse drawn anew for another object. */
  owner?: string;
  /** Room above the row (the Forge's owner (crispy, OT.R112), 2026-11-13: "spacing between the steps"): a script's header, each step, its Add row. */
  gap?: boolean;
  /**
   * Room above the row and a faint line, in the node view too (its `gap` is the Inspector's only): a condition's further
   * test and its Add a test row (the Forge's owner (crispy, OT.R112), 2026-11-13: "spacing between each condition test").
   */
  groupGap?: boolean;
  /**
   * The row a script's steps start at: the read-only rows drawn before it, not under the steps (the Forge's owner (crispy, OT.R112), 2026-11-13:
   * "since we can have many steps they get buried at the bottom").
   */
  stepsStart?: boolean;
  /** The script step this row is of (its index), for the Script panel's node view (`./scriptGraph`). */
  scriptStep?: number;
  /** A row of the step chosen in the Script panel: marked, and shown (scrolled to) when it is drawn. */
  focus?: boolean;
  /** A text field's suggestions, its own dropdown (a `datalist`): any other words still typed (a new flag's name). */
  suggest?: readonly string[];
  /**
   * A select of script steps drawn as the steps' menu (`./stepMenu`; the Forge's owner (crispy, OT.R112), 2026-11-13: the + menu's, everywhere):
   * its options the steps, by family, then any other values (Move up, Move down, Remove) after a line.
   */
  stepMenu?: boolean;
}

/**
 * A text field's suggestions as a list of its own (the Forge's owner (crispy, OT.R112), 2026-11-13: "everywhere where we have a flag dropdown, it
 * should also list all of our custom flags ... but also allow new flags by string"): a browser adaptation. Its button
 * shows every word, whatever is typed (a `datalist` shows only the ones matching the text, and no arrow); typing narrows
 * the list; a word picked is the field's value; any other text typed still stands (a new flag's name). The list is the
 * page's (`body`), fixed under the field, so a zoomed or clipped node graph never cuts it.
 */
let suggestOpen: { close(): void } | null = null;

function suggestCombo(doc: Document, input: HTMLInputElement, words: readonly string[], take: (w: string) => void): HTMLElement {
  // A flag on its pole, in the browse button's look (`fx-inspect-browse`), so it reads as a button beside the field.
  const btn = forgeEl(doc, 'button', 'fx-tool fx-inspect-browse fx-inspect-suggest') as HTMLButtonElement;
  btn.innerHTML = '<svg class="fx-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h12l-2.5 4 2.5 4H5"/></svg>';
  btn.type = 'button';
  btn.tabIndex = -1;
  btn.title = 'Pick one already named';
  btn.setAttribute('aria-label', 'Pick one already named');
  btn.disabled = input.disabled;
  const open = (filter: string): void => {
    suggestOpen?.close();
    // In the window the field is in (a popped-out Inspector's own).
    doc = input.ownerDocument;
    const shown = words.filter((w) => !filter || w.toLowerCase().includes(filter.toLowerCase()));
    if (!shown.length) return;
    const list = forgeEl(doc, 'div', 'fx-suggest-list');
    list.setAttribute('role', 'listbox');
    for (const w of shown) {
      const o = forgeEl(doc, 'button', `fx-suggest-item${w === input.value ? ' is-on' : ''}`, w) as HTMLButtonElement;
      o.type = 'button';
      o.setAttribute('role', 'option');
      // Its mousedown kept from the field, so the field's blur does not close the list before the pick.
      o.addEventListener('mousedown', (ev) => ev.preventDefault());
      o.addEventListener('click', () => { close(); input.value = w; take(w); });
      list.append(o);
    }
    const r = input.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    Object.assign(list.style, { left: `${r.left}px`, top: `${r.bottom + 2}px`, minWidth: `${Math.max(140, b.right - r.left)}px` });
    doc.body.append(list);
    // Kept on the screen: above the field when there is no room below.
    const lr = list.getBoundingClientRect();
    const vh = doc.defaultView?.innerHeight ?? 0;
    if (vh && lr.bottom > vh - 4) list.style.top = `${Math.max(4, r.top - 2 - lr.height)}px`;
    const away = (ev: Event): void => { if (!list.contains(ev.target as Node) && ev.target !== btn && ev.target !== input) close(); };
    const scrolled = (ev: Event): void => { if (!list.contains(ev.target as Node)) close(); };
    const close = (): void => {
      list.remove();
      doc.removeEventListener('mousedown', away, true);
      doc.removeEventListener('wheel', scrolled, true);
      doc.removeEventListener('scroll', scrolled, true);
      if (suggestOpen === handle) suggestOpen = null;
    };
    const handle = { close };
    suggestOpen = handle;
    doc.addEventListener('mousedown', away, true);
    doc.addEventListener('wheel', scrolled, true);
    doc.addEventListener('scroll', scrolled, true);
  };
  btn.addEventListener('mousedown', (ev) => ev.preventDefault());
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (suggestOpen && doc.querySelector('.fx-suggest-list')) { suggestOpen.close(); return; }
    open('');
  });
  input.addEventListener('input', () => open(input.value.trim()));
  input.addEventListener('keydown', (k) => { if (k.key === 'Escape' || k.key === 'Enter' || k.key === 'Tab') suggestOpen?.close(); });
  input.addEventListener('blur', () => suggestOpen?.close());
  return btn;
}

/** A row's pair with room above it where it asks (`InspectorEditor.gap`). */
function spaced(e: InspectorEditor, pair: HTMLElement[]): HTMLElement[] {
  if (e.gap) for (const x of pair) x.classList.add('fx-inspect-gap');
  if (e.groupGap) for (const x of pair) x.classList.add('fx-inspect-group');
  if (e.focus) for (const x of pair) x.classList.add('is-script-focus');
  return pair;
}

/**
 * The Data list in the Inspector: the editable fields first (`editors`), then each read-only row, a name and its value;
 * none, the list hidden. Left as it is while a text or number field is being typed in, so a redraw never takes the typing.
 */
/**
 * A dropdown of the Data list held open (a browser adaptation, FG.R2): a redraw replaces its element, which closes the
 * browser's list under the pointer -- the maps' census landing in the background did that. While one is open the redraw
 * waits (its latest call kept) and runs once the list closes: a choice, Escape / Enter / Tab, a second press, or the focus gone.
 */
const heldOpen = new WeakMap<HTMLElement, { open: boolean; pending: (() => void) | null }>();
/**
 * The editors last given to each Inspector's rows: a row left as drawn (its words unchanged) acts through these, not the
 * ones it was drawn with -- two path folders' rows read alike, and a press on the second's acted for the first
 * (2026-12-13: "when I try to press bake as objects on a path folder, it bakes another path folder").
 */
const currentEditors = new WeakMap<HTMLElement, readonly InspectorEditor[]>();

function holdWhileOpen(data: HTMLElement, s: HTMLSelectElement): void {
  const close = (): void => {
    const h = heldOpen.get(data);
    if (!h || !h.open) return;
    h.open = false;
    // After the choice's own edit (its `change`), so a redraw it asks for wins over the one kept.
    setTimeout(() => { const run = h.pending; h.pending = null; run?.(); }, 0);
  };
  s.addEventListener('mousedown', () => {
    const h = heldOpen.get(data) ?? { open: false, pending: null };
    heldOpen.set(data, h);
    if (h.open) close(); else h.open = true;
  });
  s.addEventListener('change', close);
  s.addEventListener('blur', close);
  s.addEventListener('keydown', (k) => { if (k.key === 'Escape' || k.key === 'Enter' || k.key === 'Tab') close(); });
}

/**
 * A record's key as words (the Forge's owner (crispy, OT.R112), 2026-11-25: every object's properties exposed, read as a person reads them):
 * `modelName` "Model name", `bombFile.range` "Bomb file · range", `kit.0.slot` "Kit 1 · slot"; the key on hover.
 */
export function propertyWords(key: string): string {
  const parts = key.split('.').map((p) => (/^\d+$/.test(p) ? String(Number(p) + 1) : p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()));
  const joined = parts.reduce((out, p, i) => (i === 0 ? p : /^\d+$/.test(p) ? `${out} ${p}` : `${out} · ${p}`), '');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function showInspectorData(dom: Pick<InspectorDom, 'data'>, rows: readonly (readonly [string, string])[], editors: readonly InspectorEditor[] = []): void {
  const doc = dom.data.ownerDocument;
  const held = heldOpen.get(dom.data);
  if (held?.open) { held.pending = () => showInspectorData(dom, rows, editors); return; }
  if (held) held.pending = null;
  currentEditors.set(dom.data, editors);                     // what a row kept below acts for
  const sig = JSON.stringify([rows, editors.map((e) => [e.label, e.kind, e.value, e.options, e.disabled, e.owner ?? null, !!e.drop, !!e.browse, !!e.gap, !!e.stepsStart, !!e.focus, e.suggest ?? null, !!e.stepMenu, !!e.groupGap, e.peek ? [e.peek.title, e.peek.on] : null])]);
  // Held only while a text or number field is being typed in; a choice (a select, a box) redraws at once, so a field
  // that depends on it (a door's on its map) follows, the focus kept on the same field.
  const active = dom.data.ownerDocument.activeElement;      // its own window's focus (a popped-out Inspector's)
  const typing = active instanceof HTMLInputElement && active.type !== 'checkbox' && dom.data.contains(active);
  if (dom.data.dataset['sig'] === sig || typing) return;
  const refocus = active && dom.data.contains(active) ? active.getAttribute('aria-label') : null;
  dom.data.dataset['sig'] = sig;
  const covered = new Set(editors.flatMap((e) => e.covers ?? []));
  // Each row's editor read when it is used, not when it was drawn: the latest given in its place (`currentEditors`, whose
  // rows matched these, so the same place is the same row).
  const live = (e0: InspectorEditor, i: number): InspectorEditor => new Proxy(e0, {
    get: (_, k) => Reflect.get(currentEditors.get(dom.data)?.[i] ?? e0, k),
  });
  const perEditor = editors.map(live).map((e): HTMLElement[] => {
    // A button (an ambient effect's sound played, a preview): its words its value, its press `set(true)`.
    if (e.kind === 'button') {
      const b = forgeEl(doc, 'button', 'fx-tool fx-inspect-edit fx-inspect-button', String(e.value));
      b.type = 'button';
      b.disabled = e.disabled === true;
      b.setAttribute('aria-label', e.label);
      if (e.title) b.title = e.title;
      b.addEventListener('click', () => e.set(true));
      const dd = forgeEl(doc, 'dd', '');
      dd.append(b);
      return spaced(e, [forgeEl(doc, 'dt', '', e.label), dd]);
    }
    if (e.kind === 'select' && e.stepMenu) {
      // The steps' menu: a button showing the step (its engine word in its family's colour, its words), its press the menu.
      const opts = e.options ?? [];
      const cur = opts.find(([v]) => v === String(e.value));
      const fam = STEP_FAMILY[String(e.value)];
      const b = forgeEl(doc, 'button', `fx-select fx-inspect-edit fx-step-pick${fam ? ` fx-sg-fam-${fam}` : ' is-empty'}`) as HTMLButtonElement;
      b.type = 'button';
      if (fam) b.append(forgeEl(doc, 'span', 'fx-sg-cmd', STEP_COMMAND[String(e.value)] ?? ''), forgeEl(doc, 'span', 'fx-step-pick-words', stepWords(cur?.[1] ?? '')));
      else b.append(forgeEl(doc, 'span', 'fx-step-pick-words', cur?.[1] ?? ''));
      b.disabled = e.disabled === true;
      b.setAttribute('aria-label', e.label);
      b.setAttribute('aria-haspopup', 'menu');
      if (e.title) b.title = e.title;
      const steps = opts.filter(([v]) => v in STEP_FAMILY).map(([v, w]) => [v, w] as const);
      const actions = opts.filter(([v]) => v !== '' && !(v in STEP_FAMILY)).map(([v, w]) => [v, w] as const);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (stepMenuOpen()) { closeStepMenu(); return; }
        openStepMenu(doc, b, steps, (v) => { if (v !== String(e.value)) e.set(v); }, { current: String(e.value), actions });
      });
      const dd = forgeEl(doc, 'dd', '');
      dd.append(b);
      return spaced(e, [forgeEl(doc, 'dt', '', e.label), dd]);
    }
    if (e.kind === 'xyz') {
      // A point's place (2026-12-12: "three fields, x, y, z. like a transform widget"): the Transform's axis fields,
      // scrubbed as they are (`scrubNumber`); a scrub previews, its release or a typed value the one `set`.
      const was = Array.isArray(e.value) ? e.value as readonly number[] : [0, 0, 0];
      const row = forgeEl(doc, 'div', 'fx-inspect-xyz');
      const inputs = [0, 1, 2].map((k) => {
        const i = forgeEl(doc, 'input', 'fx-num fx-stepper');
        i.type = 'number';
        i.step = '1';
        i.value = String(was[k] ?? 0);
        i.disabled = e.disabled === true;
        i.setAttribute('aria-label', `${e.label} ${'XYZ'[k]}`);
        i.title = `${e.title ? `${e.title} \u00b7 ` : ''}drag to change, click to type`;
        scrubNumber(i, { rate: 1, digits: 2 });
        return i;
      });
      const now = (): [number, number, number] => inputs.map((i, k) => { const n = Number(i.value); return Number.isFinite(n) ? n : was[k] ?? 0; }) as [number, number, number];
      let previewing = false;
      inputs.forEach((i, k) => {
        const label = forgeEl(doc, 'label', `fx-field fx-field--${'xyz'[k]}`);
        label.append(forgeEl(doc, 'span', '', 'XYZ'[k]!), i);
        row.append(label);
        i.addEventListener('change', () => { if (previewing) { previewing = false; e.previewPoint?.(null); } e.set(now()); });
        i.addEventListener('fx-scrub', (ev) => {
          const { value, cancelled } = (ev as CustomEvent<ScrubDetail>).detail;
          if (cancelled) { if (previewing) { previewing = false; e.previewPoint?.(null); } return; }
          const p = now();
          p[k] = value;
          previewing = true;
          e.previewPoint?.(p);
        });
      });
      const dd = forgeEl(doc, 'dd', '');
      dd.append(row);
      return spaced(e, [forgeEl(doc, 'dt', '', e.label), dd]);
    }
    let input: HTMLInputElement | HTMLSelectElement;
    if (e.kind === 'select') {
      const s = forgeEl(doc, 'select', 'fx-select fx-inspect-edit');
      const groups = new Map<string, HTMLOptGroupElement>();
      for (const [v, w, off, group, note] of e.options ?? []) {
        const o = forgeEl(doc, 'option', '', w);
        if (note) optionWithNote(o, w, note);
        o.value = v;
        if (off) o.disabled = true;
        if (!group) { s.append(o); continue; }
        let g = groups.get(group);
        if (!g) { g = forgeEl(doc, 'optgroup', ''); g.label = group; groups.set(group, g); s.append(g); }
        g.append(o);
      }
      s.value = String(e.value);
      holdWhileOpen(dom.data, s);
      input = s;
    } else {
      const i = forgeEl(doc, 'input', e.kind === 'check' ? 'fx-inspect-edit' : 'fx-num fx-inspect-edit');
      i.type = e.kind === 'check' ? 'checkbox' : e.kind === 'number' ? 'number' : 'text';
      if (e.kind === 'check') i.checked = e.value === true; else i.value = String(e.value);
      input = i;
    }
    input.disabled = e.disabled === true;
    let list: HTMLElement | null = null;
    if (e.suggest?.length && input instanceof HTMLInputElement && e.kind === 'text') {
      const field = input;
      field.autocomplete = 'off';
      list = suggestCombo(doc, field, e.suggest, (w) => e.set(w));
    }
    input.setAttribute('aria-label', e.label);
    if (e.title) input.title = e.title;
    input.addEventListener('change', () => {
      if (e.kind === 'check') e.set((input as HTMLInputElement).checked);
      else if (e.kind === 'number') { e.preview?.(null); const n = Number(input.value); if (Number.isFinite(n)) e.set(n); }
      else e.set(input.value);
    });
    // A scrub's values shown live (`preview`), the release's `change` the one edit.
    if (e.kind === 'number' && e.preview) {
      input.addEventListener('fx-scrub', (ev) => {
        const { value, cancelled } = (ev as CustomEvent<ScrubDetail>).detail;
        e.preview!(cancelled ? null : value);
      });
    }
    if (input instanceof HTMLInputElement && e.kind !== 'check') input.addEventListener('keydown', (k) => { if (k.key === 'Enter') input.blur(); });
    const dd = forgeEl(doc, 'dd', '');
    dd.append(input);
    if (list) { dd.classList.add('fx-inspect-browse-row'); dd.append(list); }
    if (e.browse) {
      const browse = e.browse;
      const b = forgeEl(doc, 'button', 'fx-tool fx-inspect-browse');
      b.type = 'button';
      b.innerHTML = browse.icon;
      b.title = browse.title;
      b.setAttribute('aria-label', browse.title);
      // Its own (a row shown greyed, a Custom program's, still browses: a pick makes it that asset).
      b.disabled = browse.disabled === true;
      b.addEventListener('click', (ev) => { ev.stopPropagation(); browse.open(b); });
      dd.classList.add('fx-inspect-browse-row');
      dd.append(b);
    }
    if (e.peek) {
      const pv = e.peek;
      const b = forgeEl(doc, 'button', `fx-tool fx-inspect-browse fx-inspect-preview${pv.on ? ' is-on' : ''}`);
      b.type = 'button';
      b.innerHTML = pv.icon;
      b.title = pv.title;
      b.setAttribute('aria-label', pv.title);
      b.setAttribute('aria-pressed', String(pv.on));
      b.addEventListener('click', (ev) => { ev.stopPropagation(); pv.open(b); });
      dd.classList.add('fx-inspect-browse-row');
      dd.append(b);
    }
    const dt = forgeEl(doc, 'dt', '', e.label);
    if (e.drop && !e.disabled) {
      const drop = e.drop;
      const mark = (on: boolean): void => { input.classList.toggle('is-asset-drop', on); };
      for (const el of [dt, dd]) {
        el.addEventListener('dragover', (ev) => {
          if (!drop.accepts()) return;
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
          mark(true);
        });
        el.addEventListener('dragleave', () => mark(false));
        el.addEventListener('drop', (ev) => {
          mark(false);
          if (!drop.accepts()) return;
          ev.preventDefault();
          ev.stopPropagation();
          drop.take();
        });
        // The asset tiles' own (pointer) drag: the same marks and the same take, on its moves and its release.
        el.addEventListener('pointermove', () => { if (drop.accepts()) mark(true); });
        el.addEventListener('pointerleave', () => mark(false));
        el.addEventListener('pointerup', () => { mark(false); if (drop.accepts()) drop.take(); });
      }
    }
    return spaced(e, [dt, dd]);
  });
  // A field shown once (the Forge's owner (crispy, OT.R112), 2026-11-25: every property exposed, none twice): a read-only row whose words an editor
  // already shows, or an earlier row does (a record's `team` beside the placement's own), left out.
  const seenWords = new Set(editors.map((e) => propertyWords(e.label).toLowerCase()));
  const shown = rows.filter(([k]) => {
    if (covered.has(k)) return false;
    const w = propertyWords(k).toLowerCase();
    if (seenWords.has(w)) return false;
    seenWords.add(w);
    return true;
  });
  const pair = ([k, v]: readonly [string, string]): HTMLElement[] => { const dt = forgeEl(doc, 'dt', '', propertyWords(k)); dt.title = k; return [dt, forgeEl(doc, 'dd', '', v)]; };
  // The object's id first of all (the Forge's owner (crispy, OT.R112), 2026-11-25: "for objects that have an id, move the id at the top of the
  // list"), the rest of the read-only rows where they were.
  const idRow = shown.filter(([k]) => k === 'id').flatMap(pair);
  const readOnly = shown.filter(([k]) => k !== 'id').flatMap(pair);
  // The read-only rows before a script's steps (`stepsStart`), else after every field.
  const at = editors.findIndex((e) => e.stepsStart);
  const fields = perEditor.flat();
  const ordered = [...idRow, ...(at < 0 ? [...fields, ...readOnly] : [...perEditor.slice(0, at).flat(), ...readOnly, ...perEditor.slice(at).flat()])];
  // Each name and its value one row (the Forge's owner (crispy, OT.R112), 2026-11-25: a two-column property grid, every other row shaded): a
  // `div` holding its `dt` and `dd` (a definition list's own grouping), carrying the pair's marks (a gap, a group, the
  // script's focus) so the sheet lays out and stripes whole rows.
  const rowsOf = (els: readonly HTMLElement[]): HTMLElement[] => {
    const out: HTMLElement[] = [];
    let row: HTMLElement | null = null;
    for (const el of els) {
      if (el.tagName === 'DT' || !row) {
        row = forgeEl(doc, 'div', 'fx-prop-row');
        for (const c of ['fx-inspect-gap', 'fx-inspect-group', 'is-script-focus']) if (el.classList.contains(c)) row.classList.add(c);
        out.push(row);
      }
      row.append(el);
    }
    return out;
  };
  dom.data.replaceChildren(...rowsOf(ordered));
  // The step chosen in the Script panel brought into view.
  dom.data.querySelector('.is-script-focus')?.scrollIntoView?.({ block: 'nearest' });
  dom.data.hidden = fields.length + shown.length === 0;
  if (refocus !== null) [...dom.data.querySelectorAll<HTMLElement>('.fx-inspect-edit')].find((el) => el.getAttribute('aria-label') === refocus)?.focus();
}

/** Its pad path: a START row that shows it with the selection's name (the pad edits the selection in the view). */
export function inspectorPanel(dom: InspectorDom, reveal: (id: string) => void): ForgePanel {
  const menuSection = (): MenuItem[] => [revealRow(reveal, 'inspector', 'Inspector', dom.name.textContent ?? '',
    'The selection’s place and turn · ✕ shows it in the dock')];
  return builtPanel({ id: 'inspector', title: 'Inspector', dock: 'right', order: 20, defaultOpen: true,
    padLegend: [{ button: 'circle', label: 'Deselect' }, { button: 'dpad', label: 'Rotate' }], menuSection }, dom.body);
}
