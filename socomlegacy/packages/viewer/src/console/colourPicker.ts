/**
 * CROSSHAIR-COLOUR (product track, **a browser adaptation** with no original; proposed for the owner's ruling): the
 * browser's own colour picker -- an `<input type="color">` -- behind Options > Display's "Pick a color" row
 * (`./adapters/options`). The picker is the browser's: a colour square to drag on a desktop, the device's own chooser on
 * a phone. The launcher draws none of it, and a pad can neither open nor drive it -- a button read off the Gamepad API is
 * no user activation, and a browser opens no picker without one -- so `open` answers `click` there and the code row
 * beside it (typed, the on-screen keys) is the pad's way to any colour.
 *
 * One input for the page, made at the first open and kept until `dispose`. It is drawn -- a picker is anchored to a drawn
 * box, and an input that is `display: none` opens none in some browsers -- but as one transparent pixel, out of the Tab
 * order and hidden from a reader. It sits on the page's own document, outside the console's rows, so a redraw of the rows
 * while the picker is open (each colour is drawn as it is chosen) does not close it. `input` fires as the colour moves and
 * `change` when the picker closes: each hands the colour on as the input gives it, `#rrggbb`.
 *
 * **Where the popup opens** is the browser's choice about the input's box (Chrome and Edge hang it under the box, or over
 * it where there is no room below; some browsers open a window of their own wherever they like). So the pixel is put where
 * the popup should hang: the point the caller hands in (`rowAnchor`: under the Custom rows, so the picker opens beside
 * what it changes and covers none of them), else the frame's centre.
 */
export interface ColourPicker {
  /**
   * Opens the picker on `hex` (`#rrggbb`), anchored at `at` (the page's viewport, CSS pixels; absent or null, the frame's
   * centre); every colour chosen from then on is handed to `onPick`. `click`: no user activation (a pad's press), nothing
   * opened; `none`: no document to open it on.
   */
  open(hex: string, onPick: (hex: string) => void, at?: PickerAnchor | null): 'opened' | 'click' | 'none';
  /** Removes the input; nothing is handed on after it. */
  dispose(): void;
}

/** A point of the page's own viewport, CSS pixels from its left and top: where the picker's popup hangs from. */
export interface PickerAnchor { left: number; top: number }

/** How far in from a row's right edge its anchor sits: about a desktop picker's width, so the popup ends near the row's end. */
export const PICKER_ANCHOR_INSET_PX = 260;

/**
 * The point under the first of the rows `ids` that is drawn now (`data-id`, `./render/rows`): its bottom edge,
 * `inset` in from its right edge and never left of its left edge. The row is looked for on the page's own document and
 * then in the page's frames of its own origin -- the in-match overlay draws the console in one -- and the point is
 * answered as the page's viewport sees it, the frame's place and scale applied. Null when none of them is drawn.
 */
export function rowAnchor(ids: readonly string[], doc: Document | undefined = globalThis.document, inset: number = PICKER_ANCHOR_INSET_PX): PickerAnchor | null {
  if (!doc) return null;
  const row = (d: Document | null | undefined, id: string): Element | null => { try { return d?.querySelector(`[data-id="${id}"]`) ?? null; } catch { return null; } };
  const under = (r: DOMRect): PickerAnchor => ({ left: Math.max(r.left, r.right - inset), top: r.bottom });
  for (const id of ids) {
    const own = row(doc, id);
    if (own) return under(own.getBoundingClientRect());
    for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
      let inner: Document | null = null;
      try { inner = frame.contentDocument; } catch { inner = null; }     // another origin's frame: not this page's to read
      const el = row(inner, id);
      if (!el) continue;
      const f = frame.getBoundingClientRect(), p = under(el.getBoundingClientRect());
      const kx = frame.clientWidth ? f.width / frame.clientWidth : 1, ky = frame.clientHeight ? f.height / frame.clientHeight : 1;
      return { left: f.left + p.left * kx, top: f.top + p.top * ky };
    }
  }
  return null;
}

/**
 * The input's box, a side in CSS pixels. Not a pixel: Chrome anchors its popup to the input's colour well, and a box too
 * small to hold one (a 1 px input with no padding, as first built) has none to anchor to -- the popup then opens at the
 * page's top left corner, wherever the input is (seen in a rendered run, 2026-12-01). The browser's own padding and border
 * are kept for the same reason. Unseen all the same: transparent, and no pointer reaches it.
 */
export const PICKER_BOX_PX = 24;

/** The attribute the picker's input carries, so it is told from a page's other colour inputs (the test room has its own). */
export const COLOUR_PICKER_MARK = 'data-cx-colour-picker';

/** The page's picker: the browser's, on `doc` (absent, the page's document; none there, `open` answers `none`). */
export function domColourPicker(doc: Document | undefined = globalThis.document): ColourPicker {
  let input: HTMLInputElement | null = null;
  let pick: ((hex: string) => void) | null = null;
  const chosen = (): void => { if (input && pick) pick(input.value); };
  return {
    open(hex, onPick, at = null) {
      if (!doc) return 'none';
      const act = (globalThis.navigator as Navigator & { userActivation?: { isActive: boolean } } | undefined)?.userActivation;
      if (act && !act.isActive) return 'click';
      if (!input) {
        input = doc.createElement('input');
        input.type = 'color';
        input.tabIndex = -1;
        input.setAttribute('aria-hidden', 'true');
        input.setAttribute(COLOUR_PICKER_MARK, '');
        input.style.cssText = `position: fixed; width: ${PICKER_BOX_PX}px; height: ${PICKER_BOX_PX}px; margin: 0; opacity: 0; pointer-events: none;`;
        input.addEventListener('input', chosen);
        input.addEventListener('change', chosen);
        doc.body.append(input);
      }
      pick = onPick;
      input.value = hex;
      // The popup hangs from the box's foot: the box is put with its foot on the point asked for.
      input.style.left = at ? `${Math.round(at.left)}px` : '50%';
      input.style.top = at ? `${Math.round(at.top) - PICKER_BOX_PX}px` : '50%';
      // Chrome anchors the popup to the box as it was LAST LAID OUT: a box made or moved in this same task has no layout
      // yet (the popup opened at the page's top left corner) or its old one (it opened where the box had been) -- seen in a
      // rendered run, 2026-12-01. Reading its box lays it out first.
      void input.getBoundingClientRect();
      const el = input as HTMLInputElement & { showPicker?: () => void };
      try { if (typeof el.showPicker === 'function') el.showPicker(); else el.click(); } catch { el.click(); }
      return 'opened';
    },
    dispose() {
      input?.remove();
      input = null;
      pick = null;
    },
  };
}
