/**
 * DOM writes for the page's per-frame callers (the axis widget, the crosshair, the preview's timeline): a browser
 * adaptation with no original. An unchanged value is not written, so a still frame dirties no style and repaints
 * nothing; each write a browser would otherwise treat as a change (a mutation, a style recalculation).
 */

/** `name` set to `value` on `el`, only where it is not that already. */
export function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** `el.hidden` set, only where it changes. */
export function setHidden(el: HTMLElement, hidden: boolean): void {
  if (el.hidden !== hidden) el.hidden = hidden;
}

/**
 * `ordered` put last in `parent`, in that order (later drawn over earlier in an SVG); nothing moved when they already
 * stand so. Other children stay before them.
 */
export function orderChildren(parent: Element, ordered: readonly Element[]): void {
  const kids = parent.children;
  const from = kids.length - ordered.length;
  let same = from >= 0;
  for (let i = 0; same && i < ordered.length; i++) same = kids[from + i] === ordered[i];
  if (!same) parent.append(...ordered);
}
