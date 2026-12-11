/**
 * The paint tools' modes (the Forge's owner (crispy, OT.R112), 2026-11-16: "We have 3 modes. Select(default), Paint, Sample. Depending on the mode
 * it highlights the mode button in the toolbar ... bring back the apply button, it applies [what is active] on the
 * current selection ... Pressing esc on any of these tools brings back to select ... Sample ... we can quickly toggle to
 * that mode by pressing shift+click (when in paint mode)"; a browser adaptation, FG.R2): one row for every paintable
 * layer -- the textures and the collision of Geometry mode (`./geometry/editor`), the AI cells (`./aiPaint`).
 *
 * - Select: the tool's own selection (faces, edges, objects, vertices; or AI cells), drag to select many.
 * - Paint: a click or a drag lays what is active on what the brush passes over; Shift+click samples instead.
 * - Sample: a click takes what is under the pointer as what is active, then the tool before it again.
 * - Apply: what is active laid on the selection, one edit.
 */
import { toolIconSvg } from './toolIcons';

export type PaintTool = 'select' | 'paint' | 'sample';

export interface PaintToolBarOptions {
  /** A mode's tab pressed. */
  onTool: (t: PaintTool) => void;
  /** Apply pressed: what is active on the selection. */
  onApply: () => void;
  /** Each control's tooltip, the tool's own words. */
  titles: { select: string; paint: string; sample: string; apply: string };
  /**
   * Paint, Sample and Apply each their picture before their word (`./toolIcons` `paint-*`), as the viewport palette's (the
   * Forge's owner, 2026-12-08: "add the icons to the buttons in the tool panel as well"). Off: words alone.
   */
  icons?: boolean;
}

export class PaintToolBar {
  /** The modes' tabs, then Apply: one group for the toolbar. */
  readonly row: HTMLElement;
  readonly apply: HTMLButtonElement;
  private readonly tabs = new Map<string, HTMLButtonElement>();
  private readonly tabList: HTMLElement;
  /** The tabs placed after Apply (`addTab`'s `after` 'apply'), made when the first is. */
  private tailList: HTMLElement | null = null;
  private readonly doc: Document;

  constructor(doc: Document, opts: PaintToolBarOptions) {
    this.doc = doc;
    this.row = doc.createElement('div');
    this.row.className = 'fx-paint-tools';
    const tabs = doc.createElement('div');
    this.tabList = tabs;
    tabs.className = 'fx-asset-tabs fx-geo-layer-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Tool');
    for (const [t, label] of [['select', 'Select'], ['paint', 'Paint'], ['sample', 'Sample']] as const) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-asset-tab';
      b.setAttribute('role', 'tab');
      b.dataset['paintTool'] = t;
      if (opts.icons && t !== 'select') {
        b.classList.add('fx-paint-ico-tab');
        b.innerHTML = toolIconSvg(`paint-${t}`);
        const word = doc.createElement('span');
        word.className = 'fx-paint-word';
        word.textContent = label;
        b.append(word);
      } else b.textContent = label;
      b.title = opts.titles[t];
      b.addEventListener('click', () => { opts.onTool(t); b.blur(); });
      this.tabs.set(t, b);
      tabs.append(b);
    }
    this.apply = doc.createElement('button');
    this.apply.type = 'button';
    // Drawn as the tabs beside it are (`.fx-paint-apply`; the Forge's owner (OT.R112), 2026-12-04: "why is the apply button not the same
    // color as the rest of the buttons? can we make this consistent?"), still a tool button to what finds one.
    this.apply.className = 'fx-tool fx-paint-apply';
    this.apply.dataset['paintApply'] = '';
    this.icons = opts.icons === true;
    if (this.icons) {
      const word = doc.createElement('span');
      word.textContent = 'Apply';
      this.apply.innerHTML = toolIconSvg('paint-apply');
      this.apply.append(word);
    } else this.apply.textContent = 'Apply';
    this.apply.setAttribute('aria-label', 'Apply');           // its name whatever it shows after it (`setApplyWhat`)
    this.apply.title = opts.titles.apply;
    this.applyTitle = opts.titles.apply;
    this.apply.addEventListener('click', () => { opts.onApply(); this.apply.blur(); });
    this.row.append(tabs, this.apply);
  }

  /**
   * What Apply lays, on it after its word (the Forge's owner (OT.R112), 2026-12-04: "in the apply button can you add the current active
   * thing. so either texture, surface, soil type etc"): its colour's swatch where it has one, then its name -- "Apply ■
   * Floor"; null, Apply alone. Its title says it too. Written only when it changes.
   */
  setApplyWhat(name: string | null, colour: number | null = null, picture?: (canvas: HTMLCanvasElement) => void): void {
    const key = `${name ?? ''}|${colour ?? ''}`;
    if (this.applyKey === key) return;
    this.applyKey = key;
    const doc = this.doc;
    const word = doc.createElement('span');
    word.textContent = 'Apply';
    const parts: HTMLElement[] = [word];
    if (name) {
      // A texture's own picture, small (the Forge's owner (OT.R112), 2026-12-04: "for the texture apply button show the image").
      if (picture) {
        const pic = doc.createElement('canvas');
        pic.className = 'fx-paint-apply-swatch fx-paint-apply-picture';
        pic.width = 16; pic.height = 16;
        picture(pic);
        parts.push(pic);
      } else if (colour !== null) {
        const sw = doc.createElement('span');
        sw.className = 'fx-type-swatch fx-paint-apply-swatch';
        sw.style.background = `#${colour.toString(16).padStart(6, '0')}`;
        parts.push(sw);
      }
      const what = doc.createElement('span');
      what.className = 'fx-paint-apply-what';
      what.textContent = name;
      parts.push(what);
    }
    // Its picture kept first (`icons`).
    const ico = this.icons ? this.apply.querySelector(':scope > .fx-tool-ico') : null;
    this.apply.replaceChildren(...(ico ? [ico] : []), ...parts);
    this.apply.title = name ? `${this.applyTitle} -- lays ${name}` : this.applyTitle;
  }
  private applyTitle = '';
  private icons = false;
  private applyKey = '';

  /**
   * A tool of the caller's own as a tab beside these (Geometry mode's Block; the Forge's owner (crispy, OT.R112), 2026-11-17: "it should be Tool
   * Select | Block"), after `after`'s tab; `key` its name for `show` and `setShown`.
   */
  addTab(key: string, label: string, title: string, after: string, onClick: () => void): HTMLButtonElement {
    const b = this.doc.createElement('button');
    b.type = 'button';
    b.className = 'fx-asset-tab';
    b.setAttribute('role', 'tab');
    b.dataset['paintTool'] = key;
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', () => { onClick(); b.blur(); });
    // After Apply (the Forge's owner (crispy, OT.R112), 2026-11-17: "in collision layer mode, move the apply button to the left of the create
    // button ... consistent with the texture layer"): a tab group of its own past Apply, so Apply stays with the modes it applies.
    if (after === 'apply') {
      if (!this.tailList) {
        this.tailList = this.doc.createElement('div');
        this.tailList.className = this.tabList.className;
        this.tailList.setAttribute('role', 'tablist');
        this.tailList.setAttribute('aria-label', 'Tool');
        this.apply.after(this.tailList);
      }
      this.tailList.append(b);
    } else {
      const prev = this.tabs.get(after);
      if (prev) prev.after(b); else this.tabList.append(b);
    }
    this.tabs.set(key, b);
    return b;
  }

  /** A tab's word changed, its picture kept (a tab with `icons`' picture, or words alone). */
  setLabel(key: string, word: string): void {
    const b = this.tabs.get(key);
    if (!b) return;
    const span = b.querySelector<HTMLElement>(':scope > .fx-paint-word');
    if (span) { if (span.textContent !== word) span.textContent = word; } else if (b.textContent !== word) b.textContent = word;
  }

  /** A tab by its key (a paint mode's, or one `addTab` made). */
  tabOf(key: string): HTMLButtonElement | undefined { return this.tabs.get(key); }

  /** A tab (by its key) or Apply shown or hidden: a layer offering only some of the tools. */
  setShown(key: string, on: boolean): void {
    const b = key === 'apply' ? this.apply : this.tabs.get(key);
    if (b) b.hidden = !on;
  }

  /** The tab of the tool on lit (a paint mode's, or a caller's own `addTab`). */
  show(t: string): void {
    for (const [k, b] of this.tabs) { const on = k === t; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); }
  }
}
