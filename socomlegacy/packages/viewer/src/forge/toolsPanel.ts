/**
 * Where the placing and editing tools stand (the Forge's owner (crispy, OT.R112), 2026-12-02: "a toggle in the preference to move the
 * objects/tools into the viewport on the left as a vertical panel ... do it for all the modes and layers. have an icon
 * and text for each tool"; a browser adaptation, the game has no editor): the row under the toolbar (`top`, as before)
 * or a vertical panel in the viewport (`left`, the stored word kept; drawn at its right since 2026-12-02). Kept in this browser, never in a layout; Edit > Preferences >
 * Editor sets it.
 */
import { pageSettings } from '../pageStore';

export type ToolsPlace = 'top' | 'left';

const KEY = 'forge.toolsPanel';
const listeners = new Set<(p: ToolsPlace) => void>();

/**
 * Where the tools stand: the stored place, else the panel (the Forge's owner (crispy, OT.R112), 2026-12-04: "tools in the panel should be on by
 * default"); the row under the toolbar only when chosen.
 */
export function toolsPlace(): ToolsPlace {
  return pageSettings.get(KEY) === 'top' ? 'top' : 'left';
}

/** Set where the tools stand: kept, told to every listener. */
export function setToolsPlace(p: ToolsPlace): void {
  pageSettings.set(KEY, p);
  for (const f of listeners) f(p);
}

/** Called whenever the tools' place changes. Returns the unsubscribe. */
export function onToolsPlaceChange(f: (p: ToolsPlace) => void): () => void { listeners.add(f); return () => listeners.delete(f); }

/**
 * The panel's names shown (expanded) or its pictures alone (collapsed; the Forge's owner (crispy, OT.R112), 2026-12-02: "make the tool panel
 * collapsible to just icons without the text"). Expanded until the user first collapses it (2026-12-04: "make the viewport tools uncollapsed
 * by default for the first time so that the user can discover them"); their choice kept in this browser after that.
 */
const EXPANDED_KEY = 'forge.toolsPanel.expanded';
export const toolsPanelExpanded = (): boolean => pageSettings.get(EXPANDED_KEY) !== 'off';
export function setToolsPanelExpanded(on: boolean): void { pageSettings.set(EXPANDED_KEY, on ? 'on' : 'off'); }
