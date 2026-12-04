/**
 * Where the placing and editing tools stand (the Forge's owner (crispy, OT.R112), 2026-12-02: "a toggle in the preference to move the
 * objects/tools into the viewport on the left as a vertical panel ... do it for all the modes and layers. have an icon
 * and text for each tool"; a browser adaptation, the game has no editor): the row under the toolbar (`top`, as before)
 * or a vertical panel in the viewport (`left`, the stored word kept; drawn at its right since 2026-12-02). Kept in this browser, never in a layout; Edit > Preferences >
 * Appearance sets it.
 */
import { pageSettings } from '../pageStore';

export type ToolsPlace = 'top' | 'left';

const KEY = 'forge.toolsPanel';
const listeners = new Set<(p: ToolsPlace) => void>();

/** Where the tools stand: the stored place, else the row under the toolbar. */
export function toolsPlace(): ToolsPlace {
  return pageSettings.get(KEY) === 'left' ? 'left' : 'top';
}

/** Set where the tools stand: kept, told to every listener. */
export function setToolsPlace(p: ToolsPlace): void {
  pageSettings.set(KEY, p);
  for (const f of listeners) f(p);
}

/** Called whenever the tools' place changes. Returns the unsubscribe. */
export function onToolsPlaceChange(f: (p: ToolsPlace) => void): () => void { listeners.add(f); return () => listeners.delete(f); }

/**
 * The panel's names shown (expanded) or its pictures alone (collapsed, the default; the Forge's owner (crispy, OT.R112), 2026-12-02: "make the
 * tool panel collapsible to just icons without the text. actually it should be the default"). Kept in this browser.
 */
const EXPANDED_KEY = 'forge.toolsPanel.expanded';
export const toolsPanelExpanded = (): boolean => pageSettings.get(EXPANDED_KEY) === 'on';
export function setToolsPanelExpanded(on: boolean): void { pageSettings.set(EXPANDED_KEY, on ? 'on' : 'off'); }
