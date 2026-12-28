/**
 * The dock's number scrub (a browser adaptation, FG.R2 -- the game has no editor; the gesture an engine editor's number
 * fields take): press a number field and drag left or right to change it, live; a press that does not drag past
 * `SCRUB_THRESHOLD_PX` is a click and opens the field to type, its text selected. Shift drags ten times finer, Ctrl (or
 * Cmd) ten times coarser. Escape mid-drag puts the value back.
 *
 * Its events, on the input: `fx-scrub` (a `CustomEvent<ScrubDetail>`) and `input` for each value while dragging -- a
 * live preview, no edit, as typing a digit is -- and one `change` at the release, so a whole drag is one edit to whoever
 * listens for `change` (as a typed value is). A field being typed in, or a disabled one, is left to the browser.
 *
 * Every number field of the page scrubs (the owner, 2026-11-06: one interaction everywhere): `scrubAllNumbers` hears a
 * press on any `input[type=number]` under its root; a field given its own rate (`scrubNumber`) keeps it, any other takes
 * its `step` a pixel at the step's decimals (`scrubOptionsOf`).
 */

/**
 * Whether a number field is being dragged now: the page's and the editor's own keys stand aside meanwhile (an Escape is
 * the drag's, putting the value back -- never a deselect under it).
 */
export const scrubbing = (doc: Document): boolean => doc.documentElement.classList.contains('fx-scrubbing');

/**
 * How far in from a number field's right edge, in CSS pixels, the browser draws its up / down arrows (Chromium's and
 * Firefox's are some 15 wide): a press there is the arrows' (a browser adaptation, FG.R2).
 */
export const SPIN_BUTTONS_PX = 18;
/** How far a press must travel, in CSS pixels, before it is a drag and not a click. */
export const SCRUB_THRESHOLD_PX = 3;
/** Shift's and Ctrl's factors on the rate. */
const FINE = 0.1;
const COARSE = 10;

export interface ScrubOptions {
  /** The value's change a pixel dragged. */
  rate: number;
  /** The decimals a scrubbed value keeps (default 0). */
  digits?: number;
}
/**
 * A scrub event's value; `cancelled` on the last of a drag Escape (or the pointer's cancel) ended -- its value the
 * field's at the press, which a listener that previewed may restore more exactly (a field shows a rounded value).
 */
export interface ScrubDetail { value: number; cancelled?: true }

/** The fields given their own options (`scrubNumber`): the page-wide scrub (`scrubAllNumbers`) leaves them to it. */
const own = new WeakSet<HTMLInputElement>();
/** The documents with a scrub's press live (from the press to its release or its Escape). */
const live = new WeakSet<Document>();
/**
 * Whether a scrub's press is live in `doc`. FX-9: the page's own key map hears a key first (its listener is the window's,
 * in the capture phase), so it leaves Escape to a live scrub, whose Escape puts the value back and is not the editor's
 * deselect.
 */
export function scrubLive(doc: Document): boolean {
  return live.has(doc);
}
/** Those fields' options, for the wheel's step (`wheelAllNumbers`). */
const ownOptions = new WeakMap<HTMLInputElement, ScrubOptions>();

/** The decimals a step or a value is written with (`0.25` 2, `5` 0), at most 4. */
const decimalsOf = (text: string): number => Math.min(4, text.includes('.') ? text.split('.')[1]!.replace(/e.*$/i, '').length : 0);

/**
 * A field's scrub with no options of its own: its `step` a pixel at the step's decimals; with no step (or `any`), the
 * value's own decimals' unit (1 for a whole number). A browser adaptation, as the scrub (FG.R2).
 */
export function scrubOptionsOf(input: HTMLInputElement): ScrubOptions {
  const step = input.step.trim();
  const n = Number(step);
  if (step !== '' && step.toLowerCase() !== 'any' && Number.isFinite(n) && n > 0) return { rate: n, digits: decimalsOf(step) };
  const digits = decimalsOf(input.value.trim());
  return { rate: 10 ** -digits, digits };
}

/**
 * Where a scrub or a wheel starts on `input`: its value; a blank one (a "mixed" field, its selection's values differing;
 * the Forge's owner (OT.R112), 2026-12-01: "make the drag mouse work on these mixed gui elements, it should work across all the app") from
 * its `data-scrub-from` where the panel names one, else from 0 -- held to its min and max. Dragging it sets every
 * selected thing to the one value dragged to, as typing a value there does. Null where its text is not a number.
 */
export function scrubStartOf(input: HTMLInputElement): number | null {
  const text = input.value.trim();
  if (text !== '') { const v = Number(text); return Number.isFinite(v) ? v : null; }
  const from = Number(input.dataset['scrubFrom'] ?? '');
  const v = input.dataset['scrubFrom'] !== undefined && input.dataset['scrubFrom'] !== '' && Number.isFinite(from) ? from : 0;
  const min = input.min === '' ? -Infinity : Number(input.min), max = input.max === '' ? Infinity : Number(input.max);
  return Math.min(max, Math.max(min, v));
}

/** The input made a scrub with its own options; the returned function takes it back. */
export function scrubNumber(input: HTMLInputElement, options: ScrubOptions): () => void {
  input.classList.add('fx-scrub');
  own.add(input);
  ownOptions.set(input, options);
  const onDown = (e: Event): void => { beginScrub(input, e, options); };
  input.addEventListener('pointerdown', onDown);
  return () => {
    input.removeEventListener('pointerdown', onDown);
    input.classList.remove('fx-scrub');
    own.delete(input);
    ownOptions.delete(input);
  };
}

/** A notch of the wheel, in CSS pixels of travel (a trackpad's small deltas summed to it), and a line's worth. */
const WHEEL_NOTCH_PX = 50;
const WHEEL_LINE_PX = 40;
/** How long after the wheel's last notch its steps are one edit (`change`), ms: a browser adaptation's own value. */
const WHEEL_SETTLE_MS = 400;

/**
 * Every number field under `root` stepped by the wheel while the pointer is on it (the owner, 2026-11-11: "when the mouse
 * is over them and I scroll, allow the value to be changed with the scroll direction"; a browser adaptation, FG.R2): up
 * adds a step, down takes one away -- its `step` (or its scrub's rate where it has no step), Shift a tenth, Ctrl (Cmd)
 * ten -- held to its min and max. Each notch is heard as a scrub's value (`fx-scrub`, `input`: a live preview), the
 * notches together one `change` once the wheel rests (`WHEEL_SETTLE_MS`) or the pointer leaves, so a turn of the wheel is
 * one edit. The page does not scroll under it. A disabled, read-only or typed-in field is left to the browser.
 */
export function wheelAllNumbers(root: Document | HTMLElement): () => void {
  let travel = 0;
  let active: HTMLInputElement | null = null;
  let settle: ReturnType<typeof setTimeout> | null = null;
  // The wheel has stepped the field's value since it came to it (the Forge review of 2026-12-22, row 44): only then is
  // there an edit to commit. Travel too small to make a step used to end in a `change` all the same, and a field that
  // shows a rounded number (a position) was then written back rounded: a prop at 100.4 moved to 100, an undo step
  // recorded, by scrolling the Inspector across it.
  let stepped = false;
  const commit = (): void => {
    if (settle !== null) { clearTimeout(settle); settle = null; }
    const field = active, edited = stepped;
    active = null;
    travel = 0;
    stepped = false;
    field?.removeEventListener('pointerleave', commit);
    if (edited) field?.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const onWheel = (e: Event): void => {
    const w = e as WheelEvent;
    const t = w.target;
    if (!(t instanceof HTMLInputElement) || t.type !== 'number' || t.disabled || t.readOnly) return;
    const doc = t.ownerDocument;
    if (doc.activeElement === t) return;                        // being typed in: the browser's own
    const start = scrubStartOf(t);
    if (start === null) return;
    // Up and down; and sideways where Shift is held (a browser that turns Shift and the wheel sideways, so that "Shift a
    // tenth" works there too). Sideways travel without Shift is the page's own scroll: not taken.
    const delta = w.deltaY || (w.shiftKey ? w.deltaX : 0);
    if (delta === 0) return;
    w.preventDefault();
    if (active !== t) { if (active) commit(); active = t; t.addEventListener('pointerleave', commit); }
    travel += w.deltaMode === 1 ? delta * WHEEL_LINE_PX : delta;
    if (settle !== null) clearTimeout(settle);
    settle = setTimeout(commit, WHEEL_SETTLE_MS);
    if (Math.abs(travel) < WHEEL_NOTCH_PX) return;
    const dir = travel < 0 ? 1 : -1;                            // up: more
    travel = 0;
    const options = ownOptions.get(t) ?? scrubOptionsOf(t);
    const stepText = t.step.trim(), stepNum = Number(stepText);
    const unit = stepText !== '' && stepText.toLowerCase() !== 'any' && Number.isFinite(stepNum) && stepNum > 0 ? stepNum : options.rate;
    const factor = w.shiftKey ? FINE : w.ctrlKey || w.metaKey ? COARSE : 1;
    const digits = Math.max(options.digits ?? 0, decimalsOf(String(unit * factor)));
    const min = t.min === '' ? -Infinity : Number(t.min), max = t.max === '' ? Infinity : Number(t.max);
    const next = Math.min(max, Math.max(min, start + dir * unit * factor));
    t.value = String(Number(next.toFixed(digits)));
    stepped = true;
    t.dispatchEvent(new CustomEvent<ScrubDetail>('fx-scrub', { detail: { value: Number(t.value) } }));
    t.dispatchEvent(new Event('input', { bubbles: true }));
  };
  root.addEventListener('wheel', onWheel, { capture: true, passive: false });
  return () => { root.removeEventListener('wheel', onWheel, { capture: true }); if (active) commit(); };
}

/**
 * Every number field under `root` scrubs (the owner, 2026-11-06): a press on an `input[type=number]` not given its own
 * options (`scrubNumber`) begins a scrub at `scrubOptionsOf`. One listener, so a field drawn later (a panel's redraw,
 * the Inspector's Data rows) scrubs too. The returned function takes it back.
 */
export function scrubAllNumbers(root: Document | HTMLElement): () => void {
  const onDown = (e: Event): void => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.type !== 'number' || own.has(t)) return;
    t.classList.add('fx-scrub');
    beginScrub(t, e, scrubOptionsOf(t));
  };
  root.addEventListener('pointerdown', onDown, true);
  return () => root.removeEventListener('pointerdown', onDown, true);
}

/** A press on `input`: a scrub at `options` if it drags, a click to type if it does not. */
function beginScrub(input: HTMLInputElement, e: Event, options: ScrubOptions): void {
  const doc = input.ownerDocument;
  // Escape heard on the window, ahead of every document listener (the geometry editor's deselect is one, in capture).
  const keys: Window = doc.defaultView ?? (globalThis as unknown as Window);
  const digits = options.digits ?? 0;
  let press: { x: number; start: number; blank: boolean; dragging: boolean; pointerId: number | undefined } | null = null;

  const bounded = (v: number): number => {
    const min = input.min === '' ? -Infinity : Number(input.min), max = input.max === '' ? Infinity : Number(input.max);
    return Math.min(max, Math.max(min, v));
  };
  const show = (v: number, cancelled = false): void => {
    input.value = String(Number(v.toFixed(digits)));
    const detail: ScrubDetail = cancelled ? { value: Number(input.value), cancelled: true } : { value: Number(input.value) };
    input.dispatchEvent(new CustomEvent<ScrubDetail>('fx-scrub', { detail }));
    input.dispatchEvent(new Event('input', { bubbles: true }));   // as a typed digit: a field that keeps its text hears it
  };
  const end = (): void => {
    doc.removeEventListener('pointermove', onMove);
    doc.removeEventListener('pointerup', onUp);
    doc.removeEventListener('pointercancel', onCancel);
    keys.removeEventListener('keydown', onKey, true);
    doc.documentElement.classList.remove('fx-scrubbing');
    if (press?.pointerId !== undefined) { try { input.releasePointerCapture(press.pointerId); } catch { /* not captured */ } }
    press = null;
    live.delete(doc);
  };
  const onMove = (e: Event): void => {
    const p = press;
    if (!p) return;
    const m = e as MouseEvent;
    const dx = m.clientX - p.x;
    if (!p.dragging) {
      if (Math.abs(dx) < SCRUB_THRESHOLD_PX) return;
      p.dragging = true;
      doc.documentElement.classList.add('fx-scrubbing');
    }
    const factor = m.shiftKey ? FINE : m.ctrlKey || m.metaKey ? COARSE : 1;
    show(bounded(p.start + dx * options.rate * factor));
  };
  const onUp = (): void => {
    const p = press;
    end();
    if (!p) return;
    if (p.dragging) { input.dispatchEvent(new Event('change', { bubbles: true })); return; }
    // A click: the field opens to type.
    input.focus();
    try { input.select(); } catch { /* a field that cannot select its text */ }
  };
  const onCancel = (): void => {
    const p = press;
    end();
    if (!p?.dragging) return;
    show(p.start, true);
    if (p.blank) input.value = '';                              // a mixed field back to mixed
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !press) return;
    e.preventDefault();
    e.stopImmediatePropagation();                             // the editor's Escape (deselect) is not this one
    onCancel();
  };
  const m = e as MouseEvent;
  if (m.button !== 0 || input.disabled || input.readOnly || doc.activeElement === input) return;
  // A press on the field's own up / down arrows is theirs (the Forge's owner (crispy, OT.R112), 2026-11-17: "When I click on these little spinners
  // it is a bit buggy. It clicks and selects every other click. it should not select, just click it"): the browser steps
  // the value -- its `input` and `change` as a typed one's -- never a scrub nor a click to type.
  const box = input.getBoundingClientRect();
  if (box.width > SPIN_BUTTONS_PX * 2 && m.clientX >= box.right - SPIN_BUTTONS_PX) return;
  const start = scrubStartOf(input);
  if (start === null) return;
  m.preventDefault();                                         // no focus, no caret: a press is a scrub until it is a click
  const pointerId = (e as Partial<PointerEvent>).pointerId;
  press = { x: m.clientX, start, blank: input.value.trim() === '', dragging: false, pointerId };
  live.add(doc);
  if (pointerId !== undefined) { try { input.setPointerCapture(pointerId); } catch { /* the document still hears it */ } }
  doc.addEventListener('pointermove', onMove);
  doc.addEventListener('pointerup', onUp);
  doc.addEventListener('pointercancel', onCancel);
  keys.addEventListener('keydown', onKey, true);
}
