import { selectShapeRow, type SelectScope } from './selectShape';

/**
 * The Select tool's quick settings (the Forge's owner (crispy, OT.R112), 2026-12-13: "add the gear icon next to the select
 * button again that has these settings as well. we can keep it in the tool panel, but would be nice to have a quick
 * select settings in the gear icon in the select button"; a browser adaptation, FG.R2): a gear inside a mode's Select
 * button, a popup under it, as the Play button's. The popup holds the mode's Selection shape (`./selectShape`) and whatever the
 * mode adds (`rows`); the same settings stay in Tool Properties, both working the one setting.
 *
 * The gear (never a Select press) or the button's context menu opens it; the gear again, a press elsewhere, or its
 * button leaving the view (a mode switched) closes it. No key of its own: the Forge's release gate admits a key
 * listener only by the owner's ruling (R1003).
 */
export interface SelectGearOptions {
  /** The mode whose selection settings it shows (`./selectShape`: each mode keeps its own). */
  scope: SelectScope;
  /** The gear's picture (an svg's markup). */
  gearSvg: string;
  /** The mode's own rows after the Selection shape (Object mode's Select map data / user data). */
  rows?: HTMLElement[];
  /** Told when the popup opens (to draw its rows as the settings stand). */
  onOpen?: () => void;
}

export interface SelectGear {
  readonly gear: HTMLElement;
  readonly popup: HTMLElement;
  setOpen(open: boolean): void;
}

/** Every gear's popup closer: one open at a time. */
const closers = new Set<() => void>();

export function addSelectGear(doc: Document, button: HTMLElement, opts: SelectGearOptions): SelectGear {
  const gear = doc.createElement('span');
  gear.className = 'fx-tool-gear fx-select-gear';
  gear.innerHTML = opts.gearSvg;
  gear.title = 'Select settings';
  gear.setAttribute('aria-hidden', 'true');
  button.append(gear);
  button.classList.add('fx-has-gear');
  const popup = doc.createElement('div');
  popup.className = 'fx-tool-popup fx-select-popup';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', 'Select settings');
  popup.hidden = true;
  const title = doc.createElement('div');
  title.className = 'fx-tool-popup-title';
  title.textContent = 'Select';
  popup.append(title, selectShapeRow(doc, opts.scope), ...(opts.rows ?? []));
  doc.body.append(popup);
  const setOpen = (open: boolean): void => {
    popup.hidden = !open;
    button.classList.toggle('has-popup', open);
    if (!open) return;
    for (const close of closers) if (close !== closeThis) close();   // another mode's left open: shut
    // While open, looked at once a frame: its button gone from view (its mode left, its toolbar hidden), it shuts too.
    const watch = (): void => {
      if (popup.hidden) return;
      if (!button.getClientRects().length) { setOpen(false); return; }
      doc.defaultView?.requestAnimationFrame(watch);
    };
    doc.defaultView?.requestAnimationFrame(watch);
    opts.onOpen?.();
    const r = button.getBoundingClientRect();
    popup.style.left = `${Math.max(8, Math.min(r.left, doc.documentElement.clientWidth - popup.offsetWidth - 8))}px`;
    popup.style.top = `${r.bottom + 6}px`;
  };
  const closeThis = (): void => { if (!popup.hidden) setOpen(false); };
  closers.add(closeThis);
  // The gear's press is its own: never the button's (Select chosen, a mode left).
  gear.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  gear.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); setOpen(popup.hidden); });
  button.addEventListener('contextmenu', (e) => { e.preventDefault(); setOpen(true); });
  doc.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (!popup.hidden && !popup.contains(t) && !gear.contains(t)) setOpen(false);
  });
  return { gear, popup, setOpen };
}

/**
 * A popup's checkbox row standing for `source` (a Tool Properties switch): it shows the switch as it stands (`sync`) and
 * works it as a hand would -- the switch set and its `change` heard, so the switch's own code runs.
 */
export function mirrorToggle(doc: Document, source: HTMLInputElement, label: string, title: string): { row: HTMLElement; sync(): void } {
  const row = doc.createElement('label');
  row.className = 'fx-tool-popup-row fx-shape-setting';
  row.title = title;
  const word = doc.createElement('span');
  word.textContent = label;
  const box = doc.createElement('input');
  box.type = 'checkbox';
  box.setAttribute('aria-label', label);
  box.addEventListener('change', () => {
    source.checked = box.checked;
    source.dispatchEvent(new Event('change', { bubbles: true }));
  });
  row.append(word, box);
  const sync = (): void => { box.checked = source.checked; };
  sync();
  return { row, sync };
}
