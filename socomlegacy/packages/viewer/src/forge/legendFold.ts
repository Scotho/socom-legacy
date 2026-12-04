/**
 * The viewport's panels folded to their heads (the Forge's owner (crispy, OT.R112), 2026-12-03: "Make these type of panels foldable down as well
 * ... do it for all of them except for the create panel"; a browser adaptation, FG.R2: an editor's panels, no original):
 * the collision's legend, the AI map's, the Vertex brush's, an edit tool's settings, the Scatter brush's -- every
 * `.fx-ai-legend` but Create's own (`.fx-create-panel` alone). A press on its head (not on a control in it: the Colour
 * by list, Reset) folds it to that head or opens it again; the fold is the panel's own (`is-folded`), so it stays
 * through the panel's redraws, which replace its rows and its head but not the panel.
 */

/**
 * The panels that fold: the viewport's legends. A tool's settings (`.fx-create-panel`: Create's, an edit tool's, the
 * brushes') are docked in the Tool panel since 2026-12-04 (`./toolSettingsDock`), a section of it, never folded here.
 */
export const FOLDABLE_PANEL = '.fx-ai-legend:not(.fx-create-panel)';

const CONTROL = 'button, select, input, textarea, a, label, [role="button"]';

const installed = new WeakSet<Document>();

/** Folding on `doc` (once a document). Returns its undo. */
export function installLegendFolds(doc: Document): () => void {
  if (installed.has(doc)) return () => undefined;
  installed.add(doc);
  const onClick = (e: Event): void => {
    const t = e.target instanceof Element ? e.target : null;
    const panel = t?.closest<HTMLElement>(FOLDABLE_PANEL);
    const head = panel?.firstElementChild;
    if (!panel || !head || !head.contains(t) || t!.closest(CONTROL)) return;
    const folded = panel.classList.toggle('is-folded');
    head.setAttribute('aria-expanded', String(!folded));
  };
  doc.addEventListener('click', onClick);
  return () => { doc.removeEventListener('click', onClick); installed.delete(doc); };
}
