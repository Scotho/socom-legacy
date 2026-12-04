/**
 * The Tool panel: the active tool's settings in one docked panel (the Forge's owner (crispy, OT.R112), 2026-12-04: "introduce a new panel,
 * for active tool settings. Instead of having this floating window for tools, such as create, scatter, etc, we have a
 * new docked panel, that shows these settings for the current active tool ... unify all the tool settings here"; a
 * browser adaptation, FG.R2: an editor's panel, the game has no editor). Each tool still builds its own settings
 * (Create's shape, an edit tool's last run, Clip and Mirror, the Vertex brush, the Scatter brush) and shows or hides them
 * as it starts and ends; they are all drawn here, one under another, instead of floating in the viewport. With none
 * shown, a line says so. A tool's settings coming into view bring the panel forward (`onShown`) where it is closed or
 * behind another tab, so a tool started is never without its settings.
 *
 * Two parts (the owner, the same day: "We have two concepts. Mode properties, this is the stuff in the second toolbar.
 * And tool properties, this is the properties for a specific tool ... It should be in the tool panel under a mode
 * section. and the current active tool should have a tool section. Do this for all of our mode/tools"):
 * - **Mode**: the mode's and the layer's own settings -- what the row under the toolbar held (Geometry's Surface,
 *   Texture, Vertex Paint and View; the AI map's) -- put in `modeHost()` by the page, each a row; gone where the mode
 *   has none.
 * - **Tool**: the active tool's settings, each a section headed by the tool's name (`host()`).
 */

import { pageSettings } from '../pageStore';

export interface ToolSettingsDock {
  /** The panel's body, mounted by the dock shell. */
  readonly root: HTMLElement;
  /** Where a tool puts its settings. */
  host(): HTMLElement;
  /** Where the page puts the mode's and the layer's settings (a `.fx-tools-row` of its own, so they keep the row's look). */
  modeHost(): HTMLElement;
  /** Stop watching. */
  dispose(): void;
}

/** The panel's id in the dock shell (its tab's key is its word's, `tool`). */
export const TOOL_SETTINGS_PANEL = 'tool-settings';

/** What a part with nothing in it says (the Forge's owner (crispy, OT.R112), 2026-12-04: "if there is no properties, show No Properties"). */
export const TOOL_SETTINGS_EMPTY = 'No Properties';
/** A tool's name for the Tool Properties heading: its settings' `data-tool-name`. */
export const TOOL_NAME_ATTR = 'data-tool-name';

const OPEN_KEY = (part: string): string => `forge.toolPanel.${part}.open`;

export function createToolSettingsDock(doc: Document, onShown: () => void): ToolSettingsDock {
  const root = doc.createElement('div');
  root.className = 'fx-tool-settings-panel';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Mode and tool properties');
  // Always two sections, each folding as every dock section does (`.fx-fold`; the Forge's owner (crispy, OT.R112), 2026-12-04: "in the tool panel,
  // always have two sections: 1. Mode Properties (Collapsable) 2. Tool properties (Tool Name) (Collapsable)"), each
  // kept open or shut in this browser.
  const part = (key: string, title: string): { fold: HTMLDetailsElement; name: HTMLElement } => {
    const fold = doc.createElement('details');
    fold.className = `fx-fold fx-tool-part fx-tool-${key}-part`;
    fold.open = pageSettings.get(OPEN_KEY(key)) !== '0';
    fold.addEventListener('toggle', () => { pageSettings.set(OPEN_KEY(key), fold.open ? '1' : '0'); });
    const summary = doc.createElement('summary');
    const word = doc.createElement('span');
    word.textContent = title;
    const name = doc.createElement('span');
    name.className = 'fx-tool-part-name';
    summary.append(word, name);
    fold.append(summary);
    return { fold, name };
  };
  const noProps = (cls: string): HTMLElement => {
    const p = doc.createElement('p');
    p.className = `fx-empty fx-tool-noprops ${cls}`;
    p.textContent = TOOL_SETTINGS_EMPTY;
    return p;
  };
  // Mode Properties: the mode's settings (the page moves them in), "No Properties" where none shows (CSS).
  const modePart = part('mode', 'Mode Properties');
  const mode = doc.createElement('nav');
  mode.className = 'fx-tools-row fx-tool-mode';
  mode.setAttribute('aria-label', 'Mode properties');
  modePart.fold.append(mode, noProps('fx-tool-mode-empty'));
  // Tool Properties (its name): the active tool's settings; "No Properties" where it has none.
  const toolPart = part('tool', 'Tool Properties');
  const tools = doc.createElement('div');
  tools.className = 'fx-tool-settings';
  const empty = noProps('fx-tool-settings-empty');
  tools.append(empty);
  toolPart.fold.append(tools);
  root.append(modePart.fold, toolPart.fold);
  const panels = (): HTMLElement[] => Array.from(tools.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c !== empty);
  let shownBefore = new Set<HTMLElement>();
  const check = (): void => {
    const shown = new Set(panels().filter((p) => !p.hidden));
    // Written only when it changes: a write of `hidden` is a record even when the value stays, and this watch hears it
    // -- written every check, the checks never ended and the page froze (the Forge's owner (crispy, OT.R112), 2026-12-04: "the whole app freezes
    // when I try to open the create geometry tool").
    if (empty.hidden !== shown.size > 0) empty.hidden = shown.size > 0;
    const names = [...new Set([...shown].map((p) => p.getAttribute(TOOL_NAME_ATTR)).filter((n): n is string => !!n))];
    const label = names.length ? `(${names.join(', ')})` : '';
    if (toolPart.name.textContent !== label) toolPart.name.textContent = label;
    const fresh = [...shown].some((p) => !shownBefore.has(p));
    shownBefore = shown;
    if (fresh) onShown();
  };
  const watch = new MutationObserver((records) => {
    // A panel added or taken out, shown or hidden, or renamed; a change inside one (its rows drawn again) is not news,
    // and nor is the empty line's own (`check` writes it).
    const news = records.some((r) => r.target !== empty && (r.type === 'childList' ? r.target === tools : (r.target as Node).parentNode === tools));
    if (news) check();
    watch.takeRecords();                                        // what `check` wrote, not news
  });
  watch.observe(tools, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', TOOL_NAME_ATTR] });
  check();
  return { root, host: () => tools, modeHost: () => mode, dispose: () => watch.disconnect() };
}
