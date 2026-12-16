import type { MenuItem } from '../padMenu';
import { panelContext, type ForgePageContext, type ForgeStore } from './context';
import { ForgePanelError, PANELS_MENU_HEADING, type ForgeDock, type ForgePanel, type ForgePanelInstance, type ForgeShellPage } from './panel';

/**
 * The Forge's docking workbench (the owner, 2026-11-11: "I want to be able to drag any panel to any other panel, but each
 * panel allows its own top/left/center/right/bottom section ... each panel can be split into many sub panels. Basically
 * how Visual Studio works"; a browser adaptation, FG.R2: the editor's own layout, nothing of the game's).
 *
 * The area between the toolbar and the status bar is one tree (`DockNode`): a split lays its children side by side
 * (`row`) or one over another (`column`) by their shares (`sizes`, dragged at the sashes between them); a group is a tab
 * strip over its panels, the active one drawn. A tab dragged onto a group docks it there -- the group's left, right, top or
 * bottom edge splits it, its middle adds a tab -- or onto the workbench's own edge, beside everything. The tree, the
 * closed panels' places and the sizes are kept per viewer (one key). The viewport is a panel as the rest (it cannot be
 * closed or moved, and its group draws no strip while it is alone). Docks off, Walk or a match: the viewport's alone.
 *
 * Floating windows (the Forge's owner (OT.R112), 2026-12-01: "make every docking window able to be both dockable and floating, I should be
 * able to snap it off and float it in the window and vice versa"): a tab let go anywhere but a dock guide -- a compass
 * place, the workbench's edge, a tab strip -- floats there, a window of its own over the workbench (`DockFloat`); its bar
 * moves it, and let go on a guide it docks there; Dock (or a double-click) puts it back where it came from, and a
 * double-click on a docked tab floats it. Floats are kept with the tree. A panel may open floating and start shut (`float`,
 * `startsClosed`: the UV Editor).
 *
 * The registry's contract is the shell's (`./panel` `ForgeShellPage`): mount, visibility, frame, the START menu's Panels
 * rows, the pad's focus and the workspace slot, as before.
 */
export type DockNode =
  | { kind: 'split'; dir: 'row' | 'column'; sizes: number[]; children: DockNode[] }
  | { kind: 'group'; id: string; tabs: string[]; active: string | null };
type DockGroup = Extract<DockNode, { kind: 'group' }>;
type DockSplit = Extract<DockNode, { kind: 'split' }>;
export type DockZoneDrop = 'left' | 'right' | 'top' | 'bottom' | 'center';
/**
 * A floating window (the Forge's owner (OT.R112), 2026-12-01: "make every docking window able to be both dockable and floating, I should be
 * able to snap it off and float it in the window and vice versa"; a browser adaptation, FG.R2): a group of its own,
 * outside the tree, drawn over the workbench at `rect` (the workbench's pixels), and the tree group it came from (where
 * Dock puts it back; null where it opened floating). Its `root` is a tree as the docks' is (the Forge's owner (OT.R112), 2026-12-01: "I also
 * want to be able to have multiple panels/tab in a floating window"): its tabs, and its panels side by side.
 */
export interface DockFloat {
  root: DockNode; rect: FloatRect; from: string | null;
  /**
   * Popped out (the Forge's owner (OT.R112), 2026-12-01: "a little popup button on the floating windows ... the user have to explicitly do
   * it"): drawn in a browser window of its own (another monitor), not over the workbench; never kept -- a reload draws it
   * floating again. `off` lets go of what watches it.
   */
  popped?: { win: Window; off: () => void } | null;
}
export interface FloatRect { x: number; y: number; width: number; height: number }
/** A float's least size, its size with nothing else to go by, and the most a torn-off tab takes of its group's (px). */
const FLOAT_MIN = { width: 220, height: 140 };
const FLOAT_DEFAULT = { width: 380, height: 440 };
const FLOAT_MAX_TORN = { width: 560, height: 680 };
/** How much of a float stays on the workbench when it is moved off an edge (px): its bar's grip. */
const FLOAT_KEEP_PX = 80;

export interface DockShellOptions {
  doc: Document;
  /** The workbench element the tree is drawn in. */
  workbench: HTMLElement;
  /** The workspace slot (`./panel` `createWorkspaceDock`), for a panel of dock `workspace`. */
  workspace?: HTMLElement;
  context: ForgePageContext;
  store: ForgeStore;
  /** The key the tree is kept under. */
  storeKey: string;
  /** The default tree, and each dock's home group (where a panel of that dock not in the tree goes). */
  defaults: { root: DockNode; homes: Partial<Record<ForgeDock, string>> };
  /** Whether a panel's dock is drawn (docks off, Walk, a match); every one when absent. */
  dockShown?(dock: ForgeDock): boolean;
  /** Only the viewport drawn now (docks off, Walk, a match): the tree waits. */
  maximized?(): boolean;
  /** The panel the viewport is (drawn alone while `maximized`). */
  viewportId: string;
  /** The docks shown again (a reveal while maximized). */
  showDocks?(): void;
  /** A tab's icon (its SVG markup) by its key (`dockTabKeyOf`), drawn left of its word; none, its word alone. */
  tabIcon?(key: string): string;
  /**
   * A float popped out into `win` (a browser window of its own): the page's own wiring there -- the number fields' scrub
   * and wheel, its keys heard -- and the function that lets go of it.
   */
  popOut?(win: Window): (() => void) | void;
  /**
   * The page a popped-out window opens (the site's own empty page, so its address bar shows the site and not about:blank;
   * the Forge's owner (OT.R112), 2026-12-01); absent, a blank window.
   */
  popOutUrl?: string;
}

interface Mounted { panel: ForgePanel; host: HTMLElement; instance: ForgePanelInstance; abort: AbortController; shown: boolean }

/** The smallest share a pane keeps at a sash (px). */
const MIN_PANE_PX = 80;
/** How near the workbench's own edge a drop docks beside everything (px). */
const ROOT_EDGE_PX = 26;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
let groupSeq = 0;
const newGroupId = (): string => `g-${Date.now().toString(36)}-${(groupSeq++).toString(36)}`;

/** Whether `v` is a tree as the key may hold one. */
function nodeOk(v: unknown, depth = 0): v is DockNode {
  if (!v || typeof v !== 'object' || depth > 24) return false;
  const n = v as Record<string, unknown>;
  if (n['kind'] === 'group') return typeof n['id'] === 'string' && Array.isArray(n['tabs']) && n['tabs'].every((t) => typeof t === 'string') && (n['active'] === null || typeof n['active'] === 'string');
  if (n['kind'] !== 'split' || (n['dir'] !== 'row' && n['dir'] !== 'column') || !Array.isArray(n['children']) || !Array.isArray(n['sizes'])) return false;
  const kids = n['children'] as unknown[], sizes = n['sizes'] as unknown[];
  return kids.length > 0 && kids.length === sizes.length && sizes.every((s) => typeof s === 'number' && s > 0) && kids.every((k) => nodeOk(k, depth + 1));
}
/** The floats a key may hold (`v` as kept), each well formed; any other entry dropped. */
function floatsOf(v: unknown): DockFloat[] {
  if (!Array.isArray(v)) return [];
  const out: DockFloat[] = [];
  for (const x of v) {
    const f = x as Record<string, unknown> | null;
    const r = f?.['rect'] as Record<string, unknown> | undefined;
    if (!f || !r || !['x', 'y', 'width', 'height'].every((k) => typeof r[k] === 'number' && Number.isFinite(r[k]))) continue;
    if (!(f['from'] === null || f['from'] === undefined || typeof f['from'] === 'string')) continue;
    let tree: DockNode | null = null;
    if (nodeOk(f['root'])) tree = clone(f['root']);
    else if (typeof f['id'] === 'string' && Array.isArray(f['tabs']) && (f['tabs'] as unknown[]).every((t) => typeof t === 'string')
      && (f['active'] === null || typeof f['active'] === 'string')) {
      tree = { kind: 'group', id: f['id'], tabs: [...(f['tabs'] as string[])], active: f['active'] as string | null };
    }
    tree = tree && normalize(tree);
    if (!tree) continue;
    out.push({ root: tree, rect: { x: r['x'] as number, y: r['y'] as number, width: r['width'] as number, height: r['height'] as number }, from: (f['from'] as string | null | undefined) ?? null });
  }
  return out;
}
/** Every group of a tree. */
function groupsOf(n: DockNode, out: DockGroup[] = []): DockGroup[] {
  if (n.kind === 'group') out.push(n); else for (const c of n.children) groupsOf(c, out);
  return out;
}
/** A node's parent split and its place there; null for the root. */
function parentOf(root: DockNode, target: DockNode): { split: DockSplit; at: number } | null {
  if (root.kind === 'group') return null;
  for (let i = 0; i < root.children.length; i++) {
    const c = root.children[i]!;
    if (c === target) return { split: root, at: i };
    const deeper = parentOf(c, target);
    if (deeper) return deeper;
  }
  return null;
}
/** The tree tidied: empty groups out, a split of one child its child, a split in a split of its own direction merged. */
function normalize(n: DockNode): DockNode | null {
  if (n.kind === 'group') return n.tabs.length ? n : null;
  const kids: DockNode[] = [], sizes: number[] = [];
  n.children.forEach((c, i) => {
    const k = normalize(c);
    if (!k) return;
    const s = n.sizes[i] ?? 1;
    if (k.kind === 'split' && k.dir === n.dir) {
      const total = k.sizes.reduce((a, b) => a + b, 0) || 1;
      k.children.forEach((cc, j) => { kids.push(cc); sizes.push((s * k.sizes[j]!) / total); });
    } else { kids.push(k); sizes.push(s); }
  });
  if (!kids.length) return null;
  if (kids.length === 1) return kids[0]!;
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return { kind: 'split', dir: n.dir, children: kids, sizes: sizes.map((s) => s / total) };
}

/** A drop's place: a group's edge or middle (`before` a tab of its strip), or the workbench's edge. */
type Drop = { group: DockGroup | null; zone: DockZoneDrop; before?: string };
/**
 * A place among a tab strip's tabs under the pointer: the strip's scroller, its tabs and where each lies untouched
 * (viewport x, the slide's transforms left out), the dragged tab's index among them (-1: from elsewhere), and the place
 * among the others it would take (`before` the other tab there; none: last).
 */
interface StripSpot { group: DockGroup; scroller: HTMLElement; tabs: HTMLElement[]; left: number[]; width: number[]; own: number; place: number; before?: string }
/** How near a strip's end (px) a dragged tab scrolls it, and its fastest scroll (px a frame). */
const STRIP_SCROLL_EDGE_PX = 36;
const STRIP_SCROLL_MAX_PX = 14;
/** A drag's end: a dock (`Drop`), where it is already (`'none'`), or nothing to dock on -- it floats there (null). */
type Hit = Drop | 'none' | null;
/** A panel's tab (the unit docked and dragged): its `tab` label slugged, else its own id. Its sections share it. */
const slug = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tab';
export const dockTabKeyOf = (p: Pick<ForgePanel, 'id' | 'tab'>): string => (p.tab ? slug(p.tab) : p.id);

export function createDockShell(options: DockShellOptions): ForgeShellPage {
  const { doc, workbench, store, storeKey, context } = options;
  const mounted = new Map<string, Mounted>();
  let disposed = false;
  /** The viewport's tab key (its panel's). */
  let viewportKey = options.viewportId;
  /** The tree, each closed tab's last group (its way back), and each section's open state (the viewer's own). */
  const loaded = ((): { root: DockNode; closed: Record<string, string>; open: Record<string, boolean>; floats: DockFloat[] } | null => {
    try {
      const raw = JSON.parse(store.get(storeKey) ?? 'null') as { v?: unknown; root?: unknown; closed?: unknown; open?: unknown; floats?: unknown } | null;
      if (!raw || raw.v !== 2 || !nodeOk(raw.root)) return null;
      const rec = <T>(v: unknown, ok: (x: unknown) => boolean): Record<string, T> => (v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => ok(x))) as Record<string, T> : {});
      return { root: raw.root, closed: rec<string>(raw.closed, (x) => typeof x === 'string'), open: rec<boolean>(raw.open, (x) => typeof x === 'boolean'), floats: floatsOf(raw.floats) };
    } catch { return null; }
  })();
  let root: DockNode = loaded?.root ?? clone(options.defaults.root);
  const closed: Record<string, string> = loaded?.closed ?? {};
  const open: Record<string, boolean> = loaded?.open ?? {};
  /** The floating windows, the last the topmost. */
  let floats: DockFloat[] = loaded?.floats ?? [];
  const layoutText = (): string => JSON.stringify({
    v: 2, root, closed, open,
    floats: floats.map((f) => ({ root: f.root, rect: f.rect, from: f.from })),
  });
  const save = (): void => { store.set(storeKey, layoutText()); };

  /* ---------- the workspace slot (as the zone shell's) ---------- */
  let workspaceOpen: string | null = null;
  const workspaceParts = (): { root: HTMLElement; body: HTMLElement; crumb: HTMLElement; title: HTMLElement | null; back: HTMLElement } | null => {
    const w = options.workspace;
    const body = w?.querySelector<HTMLElement>('.fx-workspace-body');
    const crumb = w?.querySelector<HTMLElement>('.fx-workspace-crumb');
    const back = w?.querySelector<HTMLElement>('[data-forge-workspace-back]');
    const title = w?.querySelector<HTMLElement>('[data-forge-workspace-title]') ?? null;
    return w && body && crumb && back ? { root: w, body, crumb, title, back } : null;
  };
  const workspace = workspaceParts();
  const closeWorkspace = (): boolean => {
    if (!workspace || workspaceOpen === null) return false;
    const m = mounted.get(workspaceOpen);
    if (m) m.host.hidden = true;
    workspaceOpen = null;
    workspace.root.hidden = true;
    workspace.crumb.textContent = '';
    if (workspace.title) workspace.title.textContent = '';
    syncShown();
    return true;
  };
  const onBack = (): void => { closeWorkspace(); };
  const onWorkspaceKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && closeWorkspace()) { e.preventDefault(); e.stopPropagation(); } };
  workspace?.back.addEventListener('click', onBack);
  workspace?.root.addEventListener('keydown', onWorkspaceKey);

  /* ---------- the tree's questions ---------- */
  const available = (p: ForgePanel): boolean => !p.availableIn || p.availableIn.includes(context.state().surface);
  const sorted = (): Mounted[] => [...mounted.values()].sort((a, b) => (a.panel.order - b.panel.order) || a.panel.id.localeCompare(b.panel.id));
  /** A tab's sections now: its panels registered and available, in their order. */
  const sectionsOf = (key: string): Mounted[] => sorted().filter((m) => m.panel.dock !== 'workspace' && dockTabKeyOf(m.panel) === key && available(m.panel));
  /** A group's tabs drawn now: those with a section. */
  const liveTabs = (g: DockGroup): string[] => g.tabs.filter((k) => !closed[k] && sectionsOf(k).length > 0);   // a closed one kept, not drawn
  /** The tree's groups and the floats' (a tab is in one of them at most). */
  const allGroups = (): DockGroup[] => [...groupsOf(root), ...floats.flatMap((f) => groupsOf(f.root))];
  const groupOf = (key: string): DockGroup | undefined => allGroups().find((g) => g.tabs.includes(key));
  const floatOf = (g: DockGroup | undefined): DockFloat | undefined => (g ? floats.find((f) => groupsOf(f.root).includes(g)) : undefined);
  /** A float's tabs drawn now, group by group. */
  const floatTabs = (f: DockFloat): string[] => groupsOf(f.root).flatMap((g) => liveTabs(g));
  /** The floats' trees tidied (`normalize`), a float emptied of every tab gone. */
  const tidyFloats = (): void => {
    floats = floats.filter((f) => { const n = normalize(f.root); if (n) f.root = n; return !!n; });
  };
  /** The tree a group is in: a float's, or the docks'; read and replaced. */
  const treeHolding = (g: DockGroup): { get(): DockNode; set(n: DockNode): void } => {
    const f = floatOf(g);
    return f ? { get: () => f.root, set: (n) => { f.root = n; } } : { get: () => root, set: (n) => { root = n; } };
  };
  const activeOf = (g: DockGroup): string | null => { const live = liveTabs(g); return live.find((k) => k === g.active) ?? live[0] ?? null; };
  const maximized = (): boolean => options.maximized?.() ?? false;
  /** A section open: the viewer's choice, else its panel's default; a tab of one section always. */
  const sectionOpen = (m: Mounted): boolean => sectionsOf(dockTabKeyOf(m.panel)).length <= 1 || (open[m.panel.id] ?? m.panel.defaultOpen);
  /** Whether a panel is drawn now: its tab its group's active one, its section open (maximized: the viewport alone). */
  const drawnNow = (m: Mounted): boolean => {
    const key = dockTabKeyOf(m.panel);
    if (maximized()) return key === viewportKey;
    const g = groupOf(key);
    return !!g && activeOf(g) === key && sectionOpen(m);
  };
  const shownNow = (m: Mounted): boolean => {
    const popped = floatOf(groupOf(dockTabKeyOf(m.panel)))?.popped;
    if ((popped ? popped.win.document.visibilityState : doc.visibilityState) === 'hidden' || !available(m.panel)) return false;
    if (options.dockShown && !options.dockShown(m.panel.dock)) return false;
    if (m.panel.dock === 'workspace') return workspaceOpen === m.panel.id;
    return drawnNow(m);
  };
  const setShown = (m: Mounted, shown: boolean): void => { if (m.shown !== shown) { m.shown = shown; m.instance.visibility?.(shown); } };
  const syncShown = (): void => { for (const m of mounted.values()) setShown(m, shownNow(m)); };
  doc.addEventListener('visibilitychange', syncShown);

  /* ---------- drawing ---------- */
  /** Where the tabs not drawn wait (their markup and state kept). */
  const stash = doc.createElement('div');
  stash.className = 'fx-dg-stash';
  stash.hidden = true;
  const overlay = doc.createElement('div');
  overlay.className = 'fx-dg-preview';
  overlay.hidden = true;
  const canvas = doc.createElement('div');
  canvas.className = 'fx-dg-root';
  /**
   * The docking guides (the owner, 2026-11-11: "show the labels of where it can be dropped"): over the group under the
   * drag, a compass of its five places, each named (Top, Left, Tab, Right, Bottom), the one a drop takes lit; along the
   * workbench's edges, its four places beside everything, named too.
   */
  const ZONE_WORDS: Record<DockZoneDrop, string> = { top: 'Top', left: 'Left', center: 'Tab', right: 'Right', bottom: 'Bottom' };
  const compass = doc.createElement('div');
  compass.className = 'fx-dg-compass';
  compass.hidden = true;
  const targets = new Map<DockZoneDrop, HTMLElement>();
  for (const zone of ['top', 'left', 'center', 'right', 'bottom'] as const) {
    const t = doc.createElement('div');
    t.className = `fx-dg-target fx-dg-target--${zone}`;
    t.dataset['zone'] = zone;
    t.textContent = ZONE_WORDS[zone];
    targets.set(zone, t);
    compass.append(t);
  }
  const edges = new Map<DockZoneDrop, HTMLElement>();
  const edgeLayer = doc.createElement('div');
  edgeLayer.className = 'fx-dg-edges';
  for (const zone of ['left', 'right', 'top', 'bottom'] as const) {
    const e = doc.createElement('div');
    e.className = `fx-dg-edge fx-dg-edge--${zone}`;
    e.textContent = zone === 'top' ? 'Dock above everything' : zone === 'bottom' ? 'Dock below everything' : `Dock ${zone} of everything`;
    edges.set(zone, e);
    edgeLayer.append(e);
  }
  /** The group the compass stands over now. */
  let compassGroup: DockGroup | null = null;
  /** The floating windows' layer, over the tree and under the guides. */
  const floatLayer = doc.createElement('div');
  floatLayer.className = 'fx-dg-floats';
  workbench.append(canvas, floatLayer, overlay, compass, edgeLayer, stash);
  /**
   * What was last drawn -- the panels' availability and whether the viewport was drawn alone -- the ONE record that
   * `refresh`, `update` and `frame` each compare against (FORGE-DOCKS, LATER 1100 and 1103): written by `render` alone,
   * whoever called it, so a maximized render made through one caller is undone through any other.
   */
  const drawnState = { availability: '', maximized: false };
  const availabilityKey = (): string => [...mounted.values()].map((m) => (available(m.panel) ? '1' : '0')).join('');
  /** Whether the state now differs from what was last drawn (`drawnState`). */
  const drawnStale = (): boolean => maximized() !== drawnState.maximized || availabilityKey() !== drawnState.availability;
  /** Whether a node has something to draw now (a tab with a section). */
  const liveNode = (n: DockNode): boolean => (n.kind === 'group' ? liveTabs(n).length > 0 : n.children.some(liveNode));
  /** Each group's element as drawn, for a drop's hit test; each group's tab strip; each float's window. */
  const elementOf = new Map<DockNode, HTMLElement>();
  const stripOf = new Map<DockGroup, HTMLElement>();
  const floatEls = new Map<DockFloat, HTMLElement>();
  /**
   * A tab strip that runs past its group's width (the owner, 2026-12-16: "Dont have a horizontal scroll bar. It should
   * just overflow ... have a gradient fade at the end, to show that there is more"; a browser adaptation, FG.R2): no
   * scroll bar, a fade at whichever end hides tabs, the wheel scrolling it sideways. Each group's scroll is kept across
   * draws (every render draws the strips anew), put back once the draw is laid out.
   */
  const stripScroll = new Map<string, number>();
  let drawnStrips: [HTMLElement, string][] = [];
  const fadeEdges = (s: HTMLElement): void => {
    const end = s.scrollWidth - s.clientWidth;
    s.classList.toggle('is-more-start', s.scrollLeft > 1);
    s.classList.toggle('is-more-end', s.scrollLeft < end - 1);
  };
  const stripSizes = typeof ResizeObserver === 'function' ? new ResizeObserver((es) => { for (const e of es) fadeEdges(e.target as HTMLElement); }) : null;
  const wireStrip = (s: HTMLElement, g: DockGroup): void => {
    s.addEventListener('scroll', () => { stripScroll.set(g.id, s.scrollLeft); fadeEdges(s); }, { passive: true });
    s.addEventListener('wheel', (e) => {
      if (s.scrollWidth <= s.clientWidth) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      e.preventDefault();
      s.scrollLeft += d;
    }, { passive: false });
    drawnStrips.push([s, g.id]);
  };
  const render = (): void => {
    if (disposed) return;
    const max = maximized();
    drawnState.availability = availabilityKey();
    drawnState.maximized = max;
    for (const m of mounted.values()) if (m.panel.dock !== 'workspace') stash.append(m.host);
    canvas.replaceChildren();
    floatLayer.replaceChildren();
    elementOf.clear();
    stripOf.clear();
    floatEls.clear();
    stripSizes?.disconnect();
    drawnStrips = [];
    if (max) {
      const alone = doc.createElement('div');
      alone.className = 'fx-dg-group fx-dg-viewport fx-dg-alone';
      alone.append(tabBody(viewportKey));
      canvas.append(alone);
    } else {
      if (liveNode(root)) canvas.append(draw(root));
      for (const f of floats) {
        if (!liveNode(f.root)) continue;
        if (f.popped) drawPopped(f); else floatLayer.append(drawFloat(f));
      }
    }
    // A popped window whose float docked, emptied or is drawn alone (a match) no more: closed, its panels back here.
    for (const f of [...poppedOpen]) {
      if (f.popped && floats.includes(f) && liveNode(f.root) && !max) continue;
      poppedOpen.delete(f);
      const p = f.popped;
      if (!p) continue;
      f.popped = null;
      p.off();
      try { if (!p.win.closed) p.win.close(); } catch { /* gone already */ }
    }
    for (const [s, id] of drawnStrips) {
      s.scrollLeft = stripScroll.get(id) ?? 0;
      fadeEdges(s);
      stripSizes?.observe(s);
    }
    syncShown();
  };
  /** A node drawn: a split's live children (one alone drawn as itself) with sashes between, a group its strip and body. */
  const draw = (n: DockNode): HTMLElement => {
    if (n.kind === 'group') return drawGroup(n);
    const kids = n.children.map((c, i) => [c, i] as const).filter(([c]) => liveNode(c));
    if (kids.length === 1) return draw(kids[0]![0]);
    const el = doc.createElement('div');
    el.className = `fx-dg-split fx-dg-${n.dir}`;
    elementOf.set(n, el);
    // The drawn children's shares made whole: a share is a fraction of the split, and flex grows its items by only the
    // sum of their grows when that sum is under 1 -- a hidden child's (a closed tab's group) left as an empty strip.
    const liveTotal = kids.reduce((sum, [, i]) => sum + (n.sizes[i] ?? 0), 0) || 1;
    kids.forEach(([c, i], k) => {
      if (k > 0) el.append(sash(n, kids[k - 1]![1], i, kids.map(([, x]) => x)));
      const childEl = draw(c);
      childEl.style.flex = `${(n.sizes[i] ?? 0) / liveTotal} 1 0`;
      el.append(childEl);
    });
    return el;
  };
  /** A sash between a split's children `ia` and `ib` (`drawn` its live ones): its drag or its arrow keys move the share between the two. */
  const sash = (split: DockSplit, ia: number, ib: number, drawn: readonly number[]): HTMLElement => {
    const el = doc.createElement('div');
    el.className = 'fx-dg-sash';
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-orientation', split.dir === 'row' ? 'vertical' : 'horizontal');
    // FC2-6 (ours; a browser adaptation, FG.R2): the dock resizer this replaced was keyboard-operable -- focusable,
    // labelled, the arrows moving it 10 px (40 with Shift) -- and the sash keeps that: reached by Tab, its keys below.
    el.tabIndex = 0;
    el.setAttribute('aria-label', 'Resize panes: drag, or the arrow keys');
    /** A move's measure: the split's length (px), the drawn children's total, the pair's share and its least. */
    const measure = (): { length: number; total: number; pair: number; min: number } => {
      const box = el.parentElement!.getBoundingClientRect();
      const length = Math.max(1, split.dir === 'row' ? box.width : box.height);
      const total = drawn.reduce((a, x) => a + split.sizes[x]!, 0) || 1;
      const pair = split.sizes[ia]! + split.sizes[ib]!;
      return { length, total, pair, min: Math.min(pair / 2, (MIN_PANE_PX / length) * total) };
    };
    /** The share before the sash set to `want`, clamped (each pane `min` at least), both neighbours drawn: the pointer's and the keys' one path. */
    const apply = (want: number, m: { total: number; pair: number; min: number }): void => {
      const na = Math.min(m.pair - m.min, Math.max(m.min, want));
      split.sizes[ia] = na;
      split.sizes[ib] = m.pair - na;
      // Over the drawn children's total, as `draw` sets them (the shares made whole).
      const before = el.previousElementSibling as HTMLElement | null, after = el.nextElementSibling as HTMLElement | null;
      if (before) before.style.flex = `${split.sizes[ia] / m.total} 1 0`;
      if (after) after.style.flex = `${split.sizes[ib] / m.total} 1 0`;
    };
    // The old resizer's keys (FC2-6): along the split only -- Left/Right for a row, Up/Down for a column; Right or Down
    // grows the pane before the sash, Left or Up shrinks it; 10 px a press, 40 with Shift, made a share as the pointer's px.
    el.addEventListener('keydown', (e) => {
      const grow = split.dir === 'row' ? 'ArrowRight' : 'ArrowDown', shrink = split.dir === 'row' ? 'ArrowLeft' : 'ArrowUp';
      if (e.key !== grow && e.key !== shrink) return;
      e.preventDefault();
      const m = measure();
      const px = (e.key === grow ? 1 : -1) * (e.shiftKey ? 40 : 10);
      apply(split.sizes[ia]! + (px / m.length) * m.total, m);
      save();
    });
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch { return; /* the pointer is gone: no drag begins, as when the call threw (no release would come) */ }
      el.classList.add('is-resizing');
      const m = measure();
      const startA = split.sizes[ia]!;
      const from = split.dir === 'row' ? e.clientX : e.clientY;
      const move = (ev: PointerEvent): void => {
        const d = (((split.dir === 'row' ? ev.clientX : ev.clientY) - from) / m.length) * m.total;
        apply(startA + d, m);
      };
      const up = (): void => {
        el.removeEventListener('pointermove', move);
        el.classList.remove('is-resizing');
        save();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up, { once: true });
      el.addEventListener('pointercancel', up, { once: true });
    });
    return el;
  };
  /**
   * A tab's body: its sections stacked as before (each its title, folded or open, the viewer's choice kept) -- a tab of one
   * section draws it alone, no title.
   */
  const tabBody = (key: string): HTMLElement => {
    const body = doc.createElement('div');
    body.className = 'fx-dg-body';
    const sections = sectionsOf(key);
    body.classList.toggle('is-single', sections.length <= 1);
    for (const m of sections) {
      const host = m.host as HTMLDetailsElement;
      const want = sectionOpen(m);
      if (host.open !== want) { setting = true; host.open = want; setting = false; }
      body.append(host);
    }
    return body;
  };
  /** The shell's own change of a section's `open` (its toggle not the viewer's). */
  let setting = false;
  const tabLabel = (key: string): string => { const s = sectionsOf(key); return s.find((m) => m.panel.tab)?.panel.tab ?? s[0]?.panel.title ?? key; };
  const drawGroup = (g: DockGroup): HTMLElement => {
    const el = doc.createElement('div');
    el.className = 'fx-dg-group';
    el.dataset['dockGroup'] = g.id;
    elementOf.set(g, el);
    const live = liveTabs(g);
    const active = activeOf(g);
    // Every group its strip, the viewport's too (its own tabs: the owner, 2026-11-11).
    el.classList.toggle('fx-dg-viewport', live.includes(viewportKey));
    {
      const strip = doc.createElement('div');
      strip.className = 'fx-dg-tabs';
      strip.setAttribute('role', 'tablist');
      strip.setAttribute('aria-label', `${PANELS_MENU_HEADING} · L1 / R1`);
      for (const k of live) strip.append(tabButton(g, k, k === active));
      wireStrip(strip, g);
      stripOf.set(g, strip);
      el.append(strip);
    }
    if (active) el.append(tabBody(active));
    return el;
  };
  /**
   * A float drawn: a window over the workbench -- its bar (a grip to move it by, Dock, close), its tree under it (its
   * groups' tab strips and bodies, sashes between them), a grip at its corner to size it. A float of one group draws that
   * group's tabs in its bar, the whole bar a place to drop a tab. A press anywhere on it brings it to the front.
   */
  const drawFloat = (f: DockFloat): HTMLElement => {
    const el = doc.createElement('div');
    el.className = 'fx-dg-float';
    el.setAttribute('role', 'dialog');
    floatEls.set(f, el);
    placeFloat(f, el);
    const keys = floatTabs(f);
    const label = keys.map(tabLabel).join(' · ');
    el.setAttribute('aria-label', label);
    const bar = doc.createElement('div');
    bar.className = 'fx-dg-float-bar';
    const grab = doc.createElement('div');
    grab.className = 'fx-dg-float-grab';
    grab.title = 'Drag to move it; let go on a dock guide to dock it · double-click docks it back';
    const button = (cls: string, data: string, text: string, title: string, run: () => void): HTMLButtonElement => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `fx-dg-float-btn ${cls}`;
      b.dataset[data] = '';
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
      b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
      return b;
    };
    const dockBtn = button('fx-dg-float-dock', 'floatDock', 'Dock', `Dock ${label} back where it was`, () => dockFloatHome(f));
    const closeBtn = button('fx-dg-float-close', 'floatClose', '✕', `Close ${label} (Window opens it again)`, () => { for (const k of floatTabs(f)) closeTab(k); });
    // Pop out (the Forge's owner (OT.R112), 2026-12-01: "make all the floating windows pop-out able ... genericaly"), only by this press;
    // a panel that cannot work in a window of its own says so (`ForgePanel.popOut: false`).
    const poppable = keys.length > 0 && keys.every((k) => sectionsOf(k).every((m) => m.panel.popOut !== false));
    const popBtn = poppable ? [button('fx-dg-float-pop', 'floatPop', '⧉', `Pop ${label} out into a window of its own (another monitor); closing it brings it back`, () => popOutFloat(f))] : [];
    const single = f.root.kind === 'group' ? f.root : null;
    let strip: HTMLElement | null = null;
    if (single) {
      // One group: its tabs in the bar, the window its element (a drop's place and the pad's group).
      el.classList.add('fx-dg-group');
      el.dataset['dockGroup'] = single.id;
      elementOf.set(single, el);
      const active = activeOf(single);
      strip = doc.createElement('div');
      strip.className = 'fx-dg-tabs';
      strip.setAttribute('role', 'tablist');
      strip.setAttribute('aria-label', `${PANELS_MENU_HEADING} · L1 / R1`);
      for (const k of liveTabs(single)) strip.append(tabButton(single, k, k === active));
      wireStrip(strip, single);
      stripOf.set(single, bar);
      bar.append(strip, grab, ...popBtn, dockBtn, closeBtn);
      el.append(bar);
      if (active) el.append(tabBody(active));
    } else {
      // Several groups: the bar its name and buttons alone, the tree under it as the docks draw theirs.
      grab.textContent = label;
      bar.append(grab, ...popBtn, dockBtn, closeBtn);
      const body = doc.createElement('div');
      body.className = 'fx-dg-float-body';
      body.append(draw(f.root));
      el.append(bar, body);
    }
    const grip = doc.createElement('div');
    grip.className = 'fx-dg-float-grip';
    grip.setAttribute('aria-hidden', 'true');
    el.append(grip);
    el.addEventListener('pointerdown', () => bringFront(f), { capture: true });
    const movable = keys.every((k) => sectionsOf(k).every((m) => m.panel.movable !== false));
    if (movable) {
      for (const h of strip ? [grab, strip] : [grab]) h.addEventListener('pointerdown', (e) => { if (e.target === h) startFloatMove(e, f, el); });
      grab.addEventListener('dblclick', () => dockFloatHome(f));
    }
    grip.addEventListener('pointerdown', (e) => startFloatResize(e, f, el));
    return el;
  };
  /** The floats popped out now (their windows closed when they dock, empty, or a match draws the viewport alone). */
  const poppedOpen = new Set<DockFloat>();
  /**
   * A float popped out: a browser window of its own at its size, beside where it was (another monitor, dragged there), the
   * page's stylesheets and theme copied in and kept in step, its panels moved in. A window the browser refuses leaves it
   * floating. Closing the window brings it back over the workbench, floating.
   */
  const popOutFloat = (f: DockFloat): void => {
    const main = doc.defaultView;
    if (!main || f.popped) return;
    const label = floatTabs(f).map(tabLabel).join(' · ');
    const wb = workbench.getBoundingClientRect();
    const left = Math.round((main.screenX || 0) + wb.left + f.rect.x + 24), top = Math.round((main.screenY || 0) + wb.top + f.rect.y + 60);
    const name = `forge-pop-${groupsOf(f.root)[0]?.id ?? 'window'}`;
    const url = options.popOutUrl ?? '';
    const win = main.open(url, name, `popup,width=${Math.round(f.rect.width)},height=${Math.round(f.rect.height)},left=${left},top=${top}`);
    if (!win) return;
    // A page of the site's own: filled once it has loaded (until then the float stays over the workbench). Its load heard,
    // and looked for a while too, should the event be missed.
    let done = false;
    const loaded = (): boolean => {
      try { return win.document.readyState === 'complete' && win.location.href !== 'about:blank'; } catch { return false; }
    };
    const fill = (): void => {
      if (done || win.closed) return;
      done = true;
      clearInterval(poll);
      fillPopOut(f, win, label);
    };
    let tries = 0;
    const poll = setInterval(() => { if (loaded()) fill(); else if (++tries > 100 || win.closed) clearInterval(poll); }, 50);
    if (!url || loaded()) fill(); else win.addEventListener('load', fill, { once: true });
  };
  /** A popped-out window filled: the page's stylesheets and theme, the page's wiring, the float's panels moved in. */
  const fillPopOut = (f: DockFloat, win: Window, label: string): void => {
    const main = doc.defaultView!;
    const pd = win.document;
    pd.title = `${label} · Forge`;
    for (const n of doc.head?.querySelectorAll('link[rel="stylesheet"], style') ?? []) pd.head.append(pd.importNode(n, true));
    // The theme and the page's own classes (`body.forge-page`, the theme's attributes), now and as they change.
    const copyLook = (): void => {
      for (const [from, to] of [[doc.documentElement, pd.documentElement], [doc.body, pd.body]] as const) {
        for (const a of [...from.attributes]) to.setAttribute(a.name, a.value);
      }
      pd.body.classList.add('fx-dg-popout-page');
    };
    copyLook();
    const look = new MutationObserver(copyLook);
    look.observe(doc.documentElement, { attributes: true });
    look.observe(doc.body, { attributes: true });
    const pageOff = options.popOut?.(win);
    const back = (): void => { popIn(f); };
    const withPage = (): void => { try { win.close(); } catch { /* gone already */ } };
    win.addEventListener('pagehide', back);
    main.addEventListener('pagehide', withPage);
    f.popped = {
      win,
      off: () => { look.disconnect(); if (pageOff) pageOff(); win.removeEventListener('pagehide', back); main.removeEventListener('pagehide', withPage); },
    };
    poppedOpen.add(f);
    render();
    win.focus?.();
  };
  /** A popped float back over the workbench, floating where it was; its window closed. */
  const popIn = (f: DockFloat): void => {
    const p = f.popped;
    if (!p) return;
    f.popped = null;
    poppedOpen.delete(f);
    p.off();
    render();                                                   // its panels back here before its window goes
    try { if (!p.win.closed) p.win.close(); } catch { /* gone already */ }
  };
  /** A popped float drawn in its window: its bar (its tabs or its name, Back into the page, Dock, close), its tree under it. */
  const drawPopped = (f: DockFloat): void => {
    const pd = f.popped!.win.document;
    const keys = floatTabs(f);
    const label = keys.map(tabLabel).join(' · ');
    const page = doc.createElement('div');
    page.className = 'fx-dg-popout';
    const bar = doc.createElement('div');
    bar.className = 'fx-dg-float-bar';
    const button = (data: string, text: string, title: string, run: () => void): HTMLButtonElement => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-dg-float-btn';
      b.dataset[data] = '';
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
      return b;
    };
    const name = doc.createElement('div');
    name.className = 'fx-dg-float-grab';
    const single = f.root.kind === 'group' ? f.root : null;
    if (single) {
      const strip = doc.createElement('div');
      strip.className = 'fx-dg-tabs';
      strip.setAttribute('role', 'tablist');
      const active = activeOf(single);
      for (const k of liveTabs(single)) strip.append(tabButton(single, k, k === active));
      wireStrip(strip, single);
      bar.append(strip);
    } else name.textContent = label;
    bar.append(name,
      button('floatIn', 'Back into the page', `Put ${label} back over the editor, floating`, () => popIn(f)),
      button('floatDock', 'Dock', `Dock ${label} back where it was`, () => dockFloatHome(f)),
      button('floatClose', '✕', `Close ${label} (Window opens it again)`, () => { for (const k of floatTabs(f)) closeTab(k); }));
    page.append(bar);
    if (single) { const active = activeOf(single); if (active) page.append(tabBody(active)); }
    else {
      const body = doc.createElement('div');
      body.className = 'fx-dg-float-body';
      body.append(draw(f.root));
      page.append(body);
    }
    pd.body.replaceChildren(page);
  };
  /** A float's rect held on the workbench (its bar's grip in reach) and at least its least size. */
  const clampFloat = (r: FloatRect): FloatRect => {
    const wb = workbench.getBoundingClientRect();
    let { x, y, width, height } = r;
    width = Math.max(FLOAT_MIN.width, width);
    height = Math.max(FLOAT_MIN.height, height);
    if (wb.width > 0 && wb.height > 0) {
      width = Math.min(width, wb.width);
      height = Math.min(height, wb.height);
      x = Math.min(wb.width - FLOAT_KEEP_PX, Math.max(FLOAT_KEEP_PX - width, x));
      y = Math.min(wb.height - 30, Math.max(0, y));
    }
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  };
  /** A float's rect held (`clampFloat`) and drawn on its window. */
  const placeFloat = (f: DockFloat, el: HTMLElement): void => {
    f.rect = clampFloat(f.rect);
    el.style.left = `${f.rect.x}px`; el.style.top = `${f.rect.y}px`;
    el.style.width = `${f.rect.width}px`; el.style.height = `${f.rect.height}px`;
  };
  /** A float to the front: the last of the floats, its window the layer's last (no redraw: a focused field kept). */
  const bringFront = (f: DockFloat): void => {
    if (floats[floats.length - 1] === f) return;
    floats = [...floats.filter((x) => x !== f), f];
    const el = floatEls.get(f);
    if (el && el.parentElement === floatLayer && floatLayer.lastElementChild !== el) floatLayer.append(el);
    save();
  };
  /** A float's window moved by its bar: let go on a dock guide, it docks there; anywhere else, it stays where it is let go. */
  const startFloatMove = (e: PointerEvent, f: DockFloat, el: HTMLElement): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    const wb = workbench.getBoundingClientRect();
    const dx = e.clientX - wb.left - f.rect.x, dy = e.clientY - wb.top - f.rect.y;
    const target = e.currentTarget as HTMLElement;
    let drop: Hit = null;
    let spot: StripSpot | null = null;
    let moved = false;
    // The gap its tabs open in a strip: their width together.
    const own = el.querySelector<HTMLElement>('.fx-dg-tabs');
    const gap = own ? [...own.querySelectorAll<HTMLElement>(':scope > .fx-dg-tab')].reduce((w, t) => w + t.offsetWidth, 0) : 0;
    const move = (ev: PointerEvent): void => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      if (!moved) { moved = true; dragging = true; doc.body.classList.add('fx-dg-dragging'); }
      f.rect = { ...f.rect, x: ev.clientX - wb.left - dx, y: ev.clientY - wb.top - dy };
      placeFloat(f, el);
      placeCompass(ev.clientX, ev.clientY, f);
      drop = hitTest(ev.clientX, ev.clientY, floatTabs(f), f);
      spot = drop && drop !== 'none' ? stripSpot(ev.clientX, ev.clientY, floatTabs(f), f) : null;
      slideTabs(spot, gap || 80, ev.clientX, 0, floatTabs(f).map(tabLabel).join(' · '));
      lightGuides(drop);
      showPreview(drop && drop !== 'none' && !spot ? drop : null);
    };
    const up = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', cancel);
      endGuides();
      dragging = false;
      const from = spot && drop && drop !== 'none' ? shownAt(spot.tabs) : null;
      if (!moved) return;
      if (drop && drop !== 'none') { dockFloat(f, drop); slid = []; if (from) landTabs(from); } else { unslide(); save(); }
    };
    const cancel = (): void => { drop = null; up(); };
    try { target.setPointerCapture(e.pointerId); } catch { /* the target still hears it */ }
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', cancel);
  };
  /** A float sized by the grip at its corner. */
  const startFloatResize = (e: PointerEvent, f: DockFloat, el: HTMLElement): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const grip = e.currentTarget as HTMLElement;
    const from = { ...f.rect }, x0 = e.clientX, y0 = e.clientY;
    const move = (ev: PointerEvent): void => { f.rect = { ...from, width: from.width + ev.clientX - x0, height: from.height + ev.clientY - y0 }; placeFloat(f, el); };
    const up = (): void => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); save(); };
    try { grip.setPointerCapture(e.pointerId); } catch { /* the grip still hears it */ }
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  };
  /**
   * A whole float docked at `drop`: into a group's middle, its tabs all join that group (its active kept); at an edge, its
   * tree goes in whole beside the group or everything, its panels as they were laid out in it.
   */
  const dockFloat = (f: DockFloat, drop: Drop): void => {
    const keys = floatTabs(f);
    if (!keys.length) return;
    if (drop.group && drop.zone === 'center') {
      const active = groupsOf(f.root).map((g) => activeOf(g)).find((k) => k !== null) ?? null;
      let before = drop.before;
      for (const k of [...keys].reverse()) { dock(k, drop.group, 'center', before); before = k; }
      const g = groupOf(keys[0]!);
      if (g && active) { g.active = active; save(); render(); }
      return;
    }
    floats = floats.filter((x) => x !== f);
    insertNode(f.root, drop.group, drop.zone);
    for (const k of keys) delete closed[k];
    tidyFloats();
    root = normalize(root) ?? clone(options.defaults.root);
    save();
    render();
  };
  /** Where a float goes back to: the group it came from, else its panel's dock's home, else beside everything on its side. */
  const homeDrop = (f: DockFloat): Drop => {
    const tree = groupsOf(root);
    const from = f.from ? tree.find((g) => g.id === f.from) : undefined;
    if (from) return { group: from, zone: 'center' };
    const first = floatTabs(f)[0] ?? groupsOf(f.root)[0]?.tabs[0] ?? '';
    const dockOf = sectionsOf(first)[0]?.panel.dock ?? 'right';
    const home = tree.find((g) => g.id === options.defaults.homes[dockOf]);
    if (home) return { group: home, zone: 'center' };
    if (dockOf === 'left' || dockOf === 'right' || dockOf === 'bottom') return { group: null, zone: dockOf };
    const view = tree.find((g) => g.tabs.includes(viewportKey)) ?? tree[0] ?? null;
    return view ? { group: view, zone: 'center' } : { group: null, zone: 'right' };
  };
  const dockFloatHome = (f: DockFloat): void => { dockFloat(f, homeDrop(f)); };
  /** One floating tab back where its window came from; the window's others stay (its last tab: the window itself, docked). */
  const dockTabHome = (key: string): void => {
    const f = floatOf(groupOf(key));
    if (!f) return;
    if (floatTabs(f).length <= 1) { dockFloatHome(f); return; }
    const d = homeDrop(f);
    dock(key, d.group, d.zone);
  };
  /**
   * A tab floated: a window of its own at `rect`; else its size where it was (the group it leaves, or its panel's own
   * float size), beside it. A tab alone in a float already is that float, moved. The viewport never floats.
   */
  const floatTab = (key: string, rect?: FloatRect): void => {
    if (key === viewportKey || !sectionsOf(key).length || sectionsOf(key).some((m) => m.panel.movable === false)) return;
    const g = groupOf(key);
    const own = floatOf(g);
    if (own && floatTabs(own).length === 1) {
      if (rect) own.rect = rect;
      floats = [...floats.filter((x) => x !== own), own];
      save();
      render();
      return;
    }
    const wb = workbench.getBoundingClientRect();
    const was = g ? elementOf.get(g)?.getBoundingClientRect() : undefined;
    const pref = sectionsOf(key).find((m) => m.panel.float)?.panel.float;
    const width = pref?.width ?? (was && was.width > 0 ? Math.min(FLOAT_MAX_TORN.width, was.width) : FLOAT_DEFAULT.width);
    const height = pref?.height ?? (was && was.height > 0 ? Math.min(FLOAT_MAX_TORN.height, was.height) : FLOAT_DEFAULT.height);
    const at = rect ?? (was && was.width > 0
      ? { x: was.left - wb.left + 40, y: was.top - wb.top + 40, width, height }
      : { x: Math.max(0, (wb.width - width) / 2), y: Math.max(0, (wb.height - height) / 3), width, height });
    const from = g && !own ? g.id : own?.from ?? null;
    takeOut(key);
    floats.push({ root: { kind: 'group', id: newGroupId(), tabs: [key], active: key }, rect: at, from });
    delete closed[key];
    tidyFloats();
    root = normalize(root) ?? clone(options.defaults.root);
    save();
    render();
  };
  const tabButton = (g: DockGroup, key: string, on: boolean): HTMLElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'fx-dg-tab';
    b.setAttribute('role', 'tab');
    b.dataset['forgeTab'] = key;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    const word = doc.createElement('span');
    const label = tabLabel(key);
    word.textContent = label;
    // Its icon left of its word (the owner, 2026-11-11).
    const art = options.tabIcon?.(key) ?? '';
    if (art) { const i = doc.createElement('span'); i.className = 'fx-dg-tab-icon'; i.setAttribute('aria-hidden', 'true'); i.innerHTML = art; b.append(i); }
    b.append(word);
    const sections = sectionsOf(key);
    b.title = `${sections.map((m) => m.panel.title).join(' · ')} · drag onto a dock guide to dock it, anywhere else to float it · double-click floats or docks it · L1 / R1 another tab`;
    const movable = sections.every((m) => m.panel.movable !== false);
    b.addEventListener('click', () => { if (!justDragged) activate(g, key); });
    if (movable) b.addEventListener('pointerdown', (e) => startTabDrag(e, key, b));
    // A double-click floats a docked tab, and docks a floating one back (the Forge's owner (OT.R112), 2026-12-01).
    if (movable) b.addEventListener('dblclick', (e) => { e.stopPropagation(); if (floatOf(g)) dockTabHome(key); else floatTab(key); });
    // Its close (the owner, 2026-11-11: the toolbar's Window menu opens it again, so a tab closes again): never the
    // viewport's. Its press is its own -- no drag, no activation.
    if (movable) {
      const x = doc.createElement('span');
      x.className = 'fx-dg-tab-close';
      x.textContent = '✕';
      x.setAttribute('role', 'button');
      x.setAttribute('aria-label', `Close ${label}`);
      x.title = `Close ${label} (Window opens it again)`;
      x.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
      x.addEventListener('click', (e) => { e.stopPropagation(); closeTab(key); });
      b.append(x);
    }
    return b;
  };
  /**
   * A tab out of the docks, kept in its place (the owner, 2026-11-11: "it should go back to where it was when it was
   * toggled off"): it stays in its group's tabs, at its index, marked `closed` -- not drawn (`liveTabs`), and a group of
   * closed tabs alone not drawn either (`liveNode`), its split's share kept -- so opening it again (`reveal`) brings it
   * back to that very group, place and size. The group shows another of its tabs meanwhile.
   */
  const closeTab = (key: string): void => {
    const g = groupOf(key);
    if (!g || key === viewportKey || sectionsOf(key).some((m) => m.panel.movable === false)) return;
    closed[key] = g.id;
    if (g.active === key) g.active = liveTabs(g)[0] ?? null;
    save();
    render();
  };
  const activate = (g: DockGroup, key: string): void => {
    if (g.active === key) return;
    g.active = key;
    save();
    render();
    for (const m of sectionsOf(key)) m.instance.update?.();
    focusTab(key);
  };

  /* ---------- a tab dragged and docked ---------- */
  let dragging = false;
  /** A drag just ended: the click its release makes is no tab's press. */
  let justDragged = false;
  const startTabDrag = (e: PointerEvent, key: string, tab: HTMLElement): void => {
    if (e.button !== 0 || tab.ownerDocument !== doc) return;      // a popped window's tab: its places are the page's
    const x0 = e.clientX, y0 = e.clientY;
    let ghost: HTMLElement | null = null;
    let drop: Hit = 'none';
    let spot: StripSpot | null = null;
    let at = { x: x0, y: y0 };
    const label = tabLabel(key);
    // The tab's width (the gap it opens in another strip) and where on it the pointer took it (its ride in its own).
    const tabWidth = tab.offsetWidth;
    const grab = x0 - tab.getBoundingClientRect().left;
    const win = doc.defaultView;
    let frame = 0;
    const update = (): void => {
      if (!ghost) return;
      placeCompass(at.x, at.y, null);
      drop = hitTest(at.x, at.y, [key], null);
      spot = stripSpot(at.x, at.y, [key], null);
      slideTabs(spot, tabWidth, at.x, grab, label);
      // Over a strip the tab shows in it (riding under the pointer in its own, the slot in another's): no ghost.
      ghost.hidden = !!spot && (spot.own >= 0 || drop !== 'none');
      ghost.style.left = `${at.x + 12}px`;
      ghost.style.top = `${at.y + 10}px`;
      // Let go here: docked (the guide lit), or floated (the ghost says so).
      ghost.textContent = drop === null ? `${label} · float` : label;
      ghost.classList.toggle('is-float', drop === null);
      lightGuides(drop);
      showPreview(drop && drop !== 'none' && !spot ? drop : null);
    };
    // Each frame of the drag: a strip held near its end scrolls, and the place under the pointer is found again.
    const tick = (): void => {
      frame = 0;
      if (!ghost) return;
      if (edgeScroll(spot, at.x)) update();
      frame = win?.requestAnimationFrame(tick) ?? 0;
    };
    const move = (ev: PointerEvent): void => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        ghost = doc.createElement('div');
        ghost.className = 'fx-dg-ghost';
        doc.body.append(ghost);
        dragging = true;
        doc.body.classList.add('fx-dg-dragging');
        tab.classList.add('is-drag-source');
        frame = win?.requestAnimationFrame(tick) ?? 0;
      }
      at = { x: ev.clientX, y: ev.clientY };
      update();
    };
    const up = (): void => {
      tab.removeEventListener('pointermove', move);
      tab.removeEventListener('pointerup', up);
      tab.removeEventListener('pointercancel', cancel);
      if (frame) win?.cancelAnimationFrame(frame);
      frame = 0;
      // Where each tab of the strip let go on shows now, for its landing after the draw.
      const from = spot && drop && drop !== 'none' && drop.zone === 'center' ? shownAt(spot.tabs) : null;
      if (from && spot && spot.own < 0 && slot.isConnected) from.set(key, slot.getBoundingClientRect().left);
      ghost?.remove();
      ghost = null;
      tab.classList.remove('is-drag-source');
      endGuides();
      const was = dragging;
      dragging = false;
      if (was) { justDragged = true; setTimeout(() => { justDragged = false; }, 0); }
      if (!was || drop === 'none') { unslide(); return; }
      if (drop) {
        dock(key, drop.group, drop.zone, drop.before);
        slid = [];
        if (from) landTabs(from);
        return;
      }
      unslide();
      // Nothing to dock on: a window of its own where it was let go, its bar under the pointer.
      const wb = workbench.getBoundingClientRect();
      const g = groupOf(key);
      const own = floatOf(g);
      const size = own && floatTabs(own).length === 1 ? own.rect : undefined;
      const pref = sectionsOf(key).find((m) => m.panel.float)?.panel.float;
      const was2 = g ? elementOf.get(g)?.getBoundingClientRect() : undefined;
      const width = size?.width ?? pref?.width ?? (was2 && was2.width > 0 ? Math.min(FLOAT_MAX_TORN.width, was2.width) : FLOAT_DEFAULT.width);
      const height = size?.height ?? pref?.height ?? (was2 && was2.height > 0 ? Math.min(FLOAT_MAX_TORN.height, was2.height) : FLOAT_DEFAULT.height);
      floatTab(key, { x: at.x - wb.left - 40, y: at.y - wb.top - 14, width, height });
    };
    const cancel = (): void => { drop = 'none'; up(); };
    try { tab.setPointerCapture(e.pointerId); } catch { return; /* the pointer is gone: no drag begins, as when the call threw (no release would come) */ }
    tab.addEventListener('pointermove', move);
    tab.addEventListener('pointerup', up);
    tab.addEventListener('pointercancel', cancel);
  };
  /**
   * Where a drag let go at (x, y) goes (the Forge's owner (OT.R112), 2026-12-01: dock or float): among a tab strip's tabs (a float's, the
   * topmost first, then the tree's; the owner, 2026-11-11: "make the tabs re-orderable"); beside everything at the
   * workbench's edge; on one of the compass's places over a group of the tree. Anywhere else -- a group's body, a float's
   * window, off the workbench -- nothing to dock on: it floats (null). `'none'`: where it already is. `keys` the tabs
   * dragged (a float's all, moved by its bar), `self` that float (never a place for itself).
   */
  const hitTest = (x: number, y: number, keys: readonly string[], self: DockFloat | null): Hit => {
    const inside = (r: DOMRect): boolean => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    const wb = workbench.getBoundingClientRect();
    if (!inside(wb)) return null;
    const key = keys.length === 1 ? keys[0]! : null;
    /** A group that is the dragged tabs alone: docking them on it changes nothing. */
    const ownLone = (g: DockGroup): boolean => liveTabs(g).length > 0 && liveTabs(g).every((k) => keys.includes(k));
    const floatsTop = [...floats].reverse().filter((f) => f !== self && !f.popped && liveNode(f.root));
    // A tab strip: a place among its tabs, or nothing -- never the workbench's edge nor a dock (the owner, 2026-11-11).
    const spot = stripSpot(x, y, keys, self);
    if (spot) {
      if (ownLone(spot.group)) return 'none';
      if (key !== null && spot.own >= 0 && spot.place === spot.own) return 'none';   // where it is
      return { group: spot.group, zone: 'center', ...(spot.before !== undefined ? { before: spot.before } : {}) };
    }
    // One of the compass's places, exactly, over a group of the docks or of a float (its middle a tab -- the viewport's
    // group too: the owner, 2026-11-11).
    const g = compassGroup;
    if (g && !compass.hidden) {
      for (const [z, t] of targets) {
        if (t.classList.contains('is-off') || !inside(t.getBoundingClientRect())) continue;
        if (ownLone(g)) return 'none';                           // its own lone group: nothing to do
        if (z === 'center' && keys.some((k) => g.tabs.includes(k))) return 'none';
        return { group: g, zone: z };
      }
    }
    // A float's window covers what is under it: let go there, off a guide, it floats.
    for (const f of floatsTop) { const el = floatEls.get(f); if (el && inside(el.getBoundingClientRect())) return null; }
    if (x - wb.left < ROOT_EDGE_PX) return { group: null, zone: 'left' };
    if (wb.right - x < ROOT_EDGE_PX) return { group: null, zone: 'right' };
    if (y - wb.top < ROOT_EDGE_PX) return { group: null, zone: 'top' };
    if (wb.bottom - y < ROOT_EDGE_PX) return { group: null, zone: 'bottom' };
    return null;
  };
  /** A strip's scroller: the strip, or the strip in a float's bar (the bar is the float's place to drop on). */
  const scrollerOf = (st: HTMLElement): HTMLElement | null => (st.classList.contains('fx-dg-tabs') ? st : st.querySelector<HTMLElement>(':scope > .fx-dg-tabs'));
  /**
   * The tab strip under (x, y) and the place among its tabs a drop there takes (`keys`, `self` as `hitTest`'s): each tab
   * where it lies untouched (its `offsetLeft`, which a transform leaves alone, so the slide never feeds back), the dragged
   * tab taken out of the row, the place the count of the others whose middle is left of x.
   */
  const stripSpot = (x: number, y: number, keys: readonly string[], self: DockFloat | null): StripSpot | null => {
    const inside = (r: DOMRect): boolean => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    const floatsTop = [...floats].reverse().filter((f) => f !== self && !f.popped && liveNode(f.root));
    const key = keys.length === 1 ? keys[0]! : null;
    for (const g of [...floatsTop.flatMap((f) => groupsOf(f.root)), ...groupsOf(root)]) {
      const strip = stripOf.get(g);
      if (!strip || !inside(strip.getBoundingClientRect())) continue;
      const scroller = scrollerOf(strip);
      if (!scroller) continue;
      const tabs = [...scroller.querySelectorAll<HTMLElement>(':scope > .fx-dg-tab')];
      const sr = scroller.getBoundingClientRect();
      const x0 = sr.left + scroller.clientLeft - scroller.scrollLeft;
      const left = tabs.map((t) => x0 + t.offsetLeft);
      const width = tabs.map((t) => t.offsetWidth);
      const own = key === null ? -1 : tabs.findIndex((t) => t.dataset['forgeTab'] === key);
      let place = 0;
      let before: string | undefined;
      let n = 0;
      for (let i = 0; i < tabs.length; i++) {
        if (i === own) continue;
        const at = left[i]! - (own >= 0 && i > own ? width[own]! : 0);
        if (x > at + width[i]! / 2) place = n + 1;
        else if (before === undefined) before = tabs[i]!.dataset['forgeTab'];
        n++;
      }
      return { group: g, scroller, tabs, left, width, own, place, ...(before !== undefined ? { before } : {}) };
    }
    return null;
  };
  /**
   * The tabs slid to where a drop would lay them (the owner, 2026-12-16: "don't show a line, instead animate the tabs
   * moving to their positions"): a gap `gap` wide opens at the place, the others easing aside (`.fx-dg-tab`'s
   * transition); the dragged tab, over its own strip, rides under the pointer (`x` less `grab`, held inside the row).
   * Off every strip, the last one's tabs ease back.
   */
  let slid: HTMLElement[] = [];
  /**
   * The place a tab from elsewhere would land, shown in its strip's gap (the owner, 2026-12-16: dragging into another
   * panel's tab area "already does it, but there is no indicator that it does"): a tab's outline in gold with its word.
   */
  const slot = doc.createElement('div');
  slot.className = 'fx-dg-slot';
  slot.setAttribute('aria-hidden', 'true');
  const hideSlot = (): void => { slot.remove(); delete slot.dataset['strip']; };
  const slideTabs = (spot: StripSpot | null, gap: number, x: number, grab: number, label = ''): void => {
    const now = spot ? spot.tabs : [];
    for (const t of slid) if (!now.includes(t)) { t.style.transform = ''; t.classList.remove('is-lifted'); }
    slid = now;
    if (!spot || spot.own >= 0) hideSlot();
    if (!spot) return;
    const { tabs, left, width, own, place } = spot;
    const open = own >= 0 ? width[own]! : gap;
    if (own < 0) {
      const s = spot.scroller;
      const x0 = s.getBoundingClientRect().left + s.clientLeft - s.scrollLeft;
      const last = tabs.length - 1;
      const at = place < tabs.length ? left[place]! : last >= 0 ? left[last]! + width[last]! : x0;
      const fresh = slot.parentElement !== s;
      if (fresh) { s.append(slot); slot.style.transition = 'none'; }
      slot.textContent = label;
      slot.style.left = `${at - x0}px`;
      slot.style.width = `${open}px`;
      if (fresh) { void slot.offsetWidth; slot.style.transition = ''; }
    }
    let n = 0;
    for (let i = 0; i < tabs.length; i++) {
      const t = tabs[i]!;
      if (i === own) {
        const last = tabs.length - 1;
        const at = Math.min(left[last]! + width[last]! - width[own]!, Math.max(left[0]!, x - grab));
        t.classList.add('is-lifted');
        t.style.transform = `translateX(${at - left[i]!}px)`;
        continue;
      }
      const to = left[i]! - (own >= 0 && i > own ? width[own]! : 0) + (n >= place ? open : 0);
      n++;
      t.style.transform = Math.abs(to - left[i]!) < 0.5 ? '' : `translateX(${to - left[i]!}px)`;
    }
  };
  /** Every slid tab back (a drag let go or called off). */
  const unslide = (): void => { for (const t of slid) { t.style.transform = ''; t.classList.remove('is-lifted'); } slid = []; hideSlot(); };
  /**
   * After a drop's draw, each tab eased from where it was shown to where it now is (its old x by its key): the tabs land
   * rather than jump.
   */
  const landTabs = (from: Map<string, number>): void => {
    for (const [k, x] of from) {
      const t = workbench.querySelector<HTMLElement>(`.fx-dg-tab[data-forge-tab="${CSS.escape(k)}"]`);
      if (!t) continue;
      const dx = x - t.getBoundingClientRect().left;
      if (Math.abs(dx) < 0.5) continue;
      t.style.transition = 'none';
      t.style.transform = `translateX(${dx}px)`;
      void t.offsetWidth;
      t.style.transition = '';
      t.style.transform = '';
    }
  };
  /** Where each tab of a strip shows now (its transform in), by key. */
  const shownAt = (tabs: readonly HTMLElement[]): Map<string, number> =>
    new Map(tabs.map((t) => [t.dataset['forgeTab'] ?? '', t.getBoundingClientRect().left] as const));
  /**
   * A strip scrolled while a drag holds near either end of it (the owner, 2026-12-16: "Allow tabs to re-ordered even if
   * they overflow, scroll the tab area when we are re-ordering"), faster the nearer the end; whether it moved.
   */
  const edgeScroll = (spot: StripSpot | null, x: number): boolean => {
    if (!spot) return false;
    const s = spot.scroller;
    const r = s.getBoundingClientRect();
    const d = x < r.left + STRIP_SCROLL_EDGE_PX ? x - (r.left + STRIP_SCROLL_EDGE_PX) : x > r.right - STRIP_SCROLL_EDGE_PX ? x - (r.right - STRIP_SCROLL_EDGE_PX) : 0;
    if (!d) return false;
    const was = s.scrollLeft;
    s.scrollLeft = was + Math.max(-STRIP_SCROLL_MAX_PX, Math.min(STRIP_SCROLL_MAX_PX, (d / STRIP_SCROLL_EDGE_PX) * STRIP_SCROLL_MAX_PX));
    return s.scrollLeft !== was;
  };
  /** The compass over the tree's group under (x, y) -- none over a tab strip, a float (not `self`) or the workbench's edge. */
  const placeCompass = (x: number, y: number, self: DockFloat | null): void => {
    const inside = (r: DOMRect | undefined): boolean => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    // Over a tab strip: a reorder only (the owner, 2026-11-11) -- no compass, no edges, the insertion bar alone.
    const overStrip = [...stripOf.entries()].some(([g, st]) => { const f = floatOf(g); return f !== self && !f?.popped && inside(st.getBoundingClientRect()); });
    edgeLayer.classList.toggle('is-quiet', overStrip);
    // The topmost float under the pointer (not the one dragged): a place among its groups; else the docks' groups.
    const topFloat = [...floats].reverse().find((f) => f !== self && !f.popped && inside(floatEls.get(f)?.getBoundingClientRect()));
    const wb = workbench.getBoundingClientRect();
    const nearEdge = x - wb.left < ROOT_EDGE_PX || wb.right - x < ROOT_EDGE_PX || y - wb.top < ROOT_EDGE_PX || wb.bottom - y < ROOT_EDGE_PX;
    const pool = topFloat ? groupsOf(topFloat.root) : nearEdge ? [] : groupsOf(root);
    const over = overStrip ? undefined : pool.find((g) => inside(elementOf.get(g)?.getBoundingClientRect()));
    if (!over) { compass.hidden = true; compassGroup = null; return; }
    const b = elementOf.get(over)!.getBoundingClientRect();
    compassGroup = over;
    compass.style.left = `${b.left - wb.left + b.width / 2}px`;
    compass.style.top = `${b.top - wb.top + b.height / 2}px`;
    // A small group: the compass scaled down to fit it.
    compass.style.setProperty('--fx-dg-compass-scale', String(Math.max(0.5, Math.min(1, (Math.min(b.width, b.height) - 12) / 168))));
    compass.hidden = false;
  };
  /** The place a drop takes lit: the workbench edge's, or the compass's. */
  const lightGuides = (drop: Hit): void => {
    const d = drop && drop !== 'none' ? drop : null;
    for (const [z, e] of edges) e.classList.toggle('is-on', !!d && !d.group && d.zone === z);
    for (const [z, t] of targets) t.classList.toggle('is-on', !!d && !!compassGroup && d.group === compassGroup && d.zone === z);
  };
  /** Every guide put away (a drag let go). */
  const endGuides = (): void => {
    overlay.hidden = true;
    compass.hidden = true;
    compassGroup = null;
    edgeLayer.classList.remove('is-quiet');
    for (const e of edges.values()) e.classList.remove('is-on');
    for (const t of targets.values()) t.classList.remove('is-on');
    doc.body.classList.remove('fx-dg-dragging');
  };
  const showPreview = (drop: Drop | null): void => {
    if (!drop) { overlay.hidden = true; return; }
    const wb = workbench.getBoundingClientRect();
    const r = drop.group ? elementOf.get(drop.group)?.getBoundingClientRect() : wb;
    if (!r) { overlay.hidden = true; return; }
    const share = drop.group ? 0.5 : 0.22;
    let left = r.left, top = r.top, w = r.width, h = r.height;
    if (drop.zone === 'left') w *= share;
    if (drop.zone === 'right') { left += w * (1 - share); w *= share; }
    if (drop.zone === 'top') h *= share;
    if (drop.zone === 'bottom') { top += h * (1 - share); h *= share; }
    overlay.style.left = `${left - wb.left}px`;
    overlay.style.top = `${top - wb.top}px`;
    overlay.style.width = `${w}px`;
    overlay.style.height = `${h}px`;
    overlay.hidden = false;
  };
  /** Take a tab out of its group (the group gone, at the next tidy, if it empties); its group's id. */
  const takeOut = (key: string): string | null => {
    const g = groupOf(key);
    if (!g) return null;
    g.tabs = g.tabs.filter((t) => t !== key);
    if (g.active === key) g.active = g.tabs[0] ?? null;
    return g.id;
  };
  /**
   * Dock a tab: into `group`'s middle (a tab), at its edge (the group split, the tab's new group beside it), or with no
   * group at the workbench's edge (beside everything). One step, kept.
   */
  const dock = (key: string, group: DockGroup | null, zone: DockZoneDrop, before?: string): void => {
    takeOut(key);
    if (group && zone === 'center') {
      const at = before === undefined ? -1 : group.tabs.indexOf(before);
      if (at < 0) group.tabs.push(key); else group.tabs.splice(at, 0, key);
      group.active = key;
    } else insertNode({ kind: 'group', id: newGroupId(), tabs: [key], active: key }, group, zone);
    delete closed[key];
    tidyFloats();
    root = normalize(root) ?? clone(options.defaults.root);
    save();
    render();
  };
  /**
   * `node` laid beside `group` at its edge `zone` (the group split, in whichever tree holds it: the docks' or a float's),
   * or with no group beside everything at the workbench's edge. The caller tidies and draws.
   */
  const insertNode = (node: DockNode, group: DockGroup | null, zone: DockZoneDrop): void => {
    const dir: 'row' | 'column' = zone === 'left' || zone === 'right' ? 'row' : 'column';
    const first = zone === 'left' || zone === 'top';
    if (!group) {
      if (root.kind === 'split' && root.dir === dir) {
        const total = root.sizes.reduce((a, b) => a + b, 0) || 1;
        root.children.splice(first ? 0 : root.children.length, 0, node);
        root.sizes.splice(first ? 0 : root.sizes.length, 0, total * 0.22);
      } else root = { kind: 'split', dir, children: first ? [node, root] : [root, node], sizes: first ? [0.22, 0.78] : [0.78, 0.22] };
      return;
    }
    const tree = treeHolding(group);
    const p = parentOf(tree.get(), group);
    const share = group.tabs.includes(viewportKey) ? 0.3 : 0.5;
    if (p && p.split.dir === dir) {
      const s = p.split.sizes[p.at]!;
      p.split.sizes[p.at] = s * (1 - share);
      p.split.children.splice(first ? p.at : p.at + 1, 0, node);
      p.split.sizes.splice(first ? p.at : p.at + 1, 0, s * share);
    } else {
      const split: DockSplit = { kind: 'split', dir, children: first ? [node, group] : [group, node], sizes: first ? [share, 1 - share] : [1 - share, share] };
      if (p) p.split.children[p.at] = split; else tree.set(split);
    }
  };
  /** A tab put where it belongs when it is not in the tree: its closed group, else its dock's home, else the largest group. */
  const place = (key: string, dockOf: ForgeDock): void => {
    const back = closed[key] ? allGroups().find((g) => g.id === closed[key]) : undefined;
    delete closed[key];
    // A panel that opens floating (the UV Editor): a window of its own, at its size, over the workbench's middle.
    const pref = sectionsOf(key).find((m) => m.panel.float)?.panel.float;
    if (!back && pref) {
      const wb = workbench.getBoundingClientRect();
      floats.push({
        root: { kind: 'group', id: newGroupId(), tabs: [key], active: key },
        rect: { x: Math.max(0, (wb.width - pref.width) / 2), y: Math.max(0, (wb.height - pref.height) / 3), width: pref.width, height: pref.height },
        from: null,
      });
      return;
    }
    const groups = groupsOf(root);
    const home = options.defaults.homes[dockOf];
    const target = back ?? groups.find((g) => g.id === home) ?? groups.find((g) => !g.tabs.includes(viewportKey)) ?? groups[0];
    if (!target) return;
    if (!target.tabs.includes(key)) target.tabs.push(key);
    if (!target.active) target.active = key;
  };
  /* ---------- the menu and the pad ---------- */
  const panelRow = (m: Mounted, own: MenuItem | undefined): MenuItem => {
    const id = m.panel.id;
    const toggle = (): void => { if (shell.isOpen(id)) shell.collapse(id); else shell.reveal(id); };
    return {
      ...own, id: `panel-${id}`, label: own?.label ?? m.panel.title, value: own?.value ?? (shell.isOpen(id) ? 'Shown' : 'Folded'),
      note: own?.note ?? '✕ shows or folds it · ← folds it · → shows it',
      act: () => { (own?.act ?? toggle)(); if (shell.isOpen(id)) focusTab(dockTabKeyOf(m.panel)); },
      left: () => shell.collapse(id), right: () => shell.reveal(id),
    };
  };
  const focusTab = (key: string): void => { workbench.querySelector<HTMLElement>(`.fx-dg-tab[data-forge-tab="${CSS.escape(key)}"]`)?.focus(); };

  const shell: ForgeShellPage = {
    register(panel) {
      if (disposed) throw new ForgePanelError('DISPOSED', `${panel.id}: the Forge has closed`);
      if (mounted.has(panel.id)) throw new ForgePanelError('DUPLICATE', `${panel.id}: a panel of that id is registered`);
      let host: HTMLElement;
      const abort = new AbortController();
      if (panel.dock === 'workspace') {
        if (!workspace) throw new ForgePanelError('NO_DOCK', `${panel.id}: the Forge has no workspace dock`);
        host = doc.createElement('section');
        host.hidden = true;
        workspace.body.append(host);
      } else {
        // A section as before: its title a fold (the viewer's choice kept); a tab of one section draws no title.
        const d = doc.createElement('details');
        d.className = 'fx-panel';
        const summary = doc.createElement('summary');
        summary.textContent = panel.title;
        d.append(summary);
        d.open = open[panel.id] ?? panel.defaultOpen;
        d.addEventListener('toggle', () => {
          if (setting) return;
          const m = mounted.get(panel.id);
          if (!m || sectionsOf(dockTabKeyOf(panel)).length <= 1) return;
          if (d.open !== (open[panel.id] ?? panel.defaultOpen)) { open[panel.id] = d.open; save(); }
          if (d.open) m.instance.update?.();
          syncShown();
        }, { signal: abort.signal });
        host = d;
        stash.append(host);
      }
      host.dataset['forgePanel'] = panel.id;
      host.setAttribute('aria-label', panel.title);
      let instance: ForgePanelInstance;
      try { instance = panel.mount(host, panelContext(context, abort.signal)); }
      catch (e) { abort.abort(); host.remove(); throw e; }
      mounted.set(panel.id, { panel, host, instance, abort, shown: true });
      if (panel.id === options.viewportId) viewportKey = dockTabKeyOf(panel);
      // Its tab not in the tree and not closed by the viewer: where it belongs (new to a kept layout, or the first visit).
      const key = dockTabKeyOf(panel);
      // A tab the viewer closed stays closed (`closed`) till the Window menu opens it again.
      if (panel.dock !== 'workspace' && !groupOf(key) && !(key in closed)) {
        if (panel.startsClosed) closed[key] = '';               // shut till revealed (a tool window opened by a button)
        else place(key, panel.dock);
        save();
      }
      render();
    },
    unregister(id) {
      const m = mounted.get(id);
      if (!m) return;
      mounted.delete(id);
      if (workspaceOpen === id) closeWorkspace();
      m.abort.abort();
      try { m.instance.dispose(); } finally { m.host.remove(); }
      render();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      doc.removeEventListener('visibilitychange', syncShown);
      workspace?.back.removeEventListener('click', onBack);
      workspace?.root.removeEventListener('keydown', onWorkspaceKey);
      for (const m of sorted().reverse()) { mounted.delete(m.panel.id); m.abort.abort(); try { m.instance.dispose(); } finally { m.host.remove(); } }
      for (const f of [...poppedOpen]) { const pw = f.popped; f.popped = null; pw?.off(); try { pw?.win.close(); } catch { /* gone already */ } }
      poppedOpen.clear();
      canvas.remove(); floatLayer.remove(); overlay.remove(); stash.remove(); stripSizes?.disconnect();
    },
    panels: () => sorted().map((m) => m.panel.id),
    menuItems() {
      const listed = sorted().filter((m) => available(m.panel) && m.panel.dock !== 'workspace' && m.panel.id !== options.viewportId);
      const own = new Map<string, MenuItem>();
      const sections: MenuItem[] = [];
      for (const m of sorted().filter((x) => available(x.panel))) {
        const rows: MenuItem[] = [];
        for (const r of m.panel.menuSection?.() ?? []) { if (r.id === `panel-${m.panel.id}`) own.set(m.panel.id, r); else rows.push(r); }
        if (rows.some((r) => !r.heading)) sections.push(...rows);
      }
      if (listed.length === 0) return sections;
      return [...sections, { id: 'panels', label: PANELS_MENU_HEADING, heading: true }, ...listed.map((m) => panelRow(m, own.get(m.panel.id)))];
    },
    update() {
      for (const m of mounted.values()) m.instance.update?.();
      if (drawnStale()) render(); else syncShown();
    },
    refresh() {
      if (drawnStale()) render(); else syncShown();
    },
    frame(dt, now) {
      // Docks off, Walk or a match begun or ended -- whichever caller drew the last state: the tree drawn again (the
      // viewport alone, or everything). Every page frame: the flag alone against the one record, no availability string.
      if (maximized() !== drawnState.maximized) render();
      syncShown();
      for (const m of mounted.values()) if (m.shown) m.instance.frame?.(dt, now);
    },
    reveal(id) {
      const m = mounted.get(id);
      if (!m) return;
      if (m.panel.dock === 'workspace') {
        if (!workspace) return;
        if (workspaceOpen !== null && workspaceOpen !== id) closeWorkspace();
        workspaceOpen = id;
        m.host.hidden = false;
        workspace.crumb.textContent = `Forge › ${m.panel.title}`;
        if (workspace.title) workspace.title.textContent = m.panel.title;
        workspace.root.hidden = false;
        workspace.back.focus();
        syncShown();
        return;
      }
      if (maximized()) options.showDocks?.();
      const key = dockTabKeyOf(m.panel);
      // A tab closed in its place: back there, as it was (`closeTab`); one no group holds (a layout kept before): placed.
      if (closed[key] && groupOf(key)) delete closed[key];
      else if (!groupOf(key)) place(key, m.panel.dock);
      const g = groupOf(key);
      if (g) g.active = key;
      open[id] = true;                                         // shown: its section open, the viewer's choice
      save();
      render();
      m.instance.update?.();
      m.host.scrollIntoView?.({ block: 'nearest' });
    },
    collapse(id) {
      const m = mounted.get(id);
      if (!m) return;
      if (m.panel.dock === 'workspace') { if (workspaceOpen === id) closeWorkspace(); return; }
      if (m.panel.movable === false) return;                    // the viewport stays
      const key = dockTabKeyOf(m.panel);
      // A section of several folded, as before; a tab of one closed (the Window menu opens it again).
      if (sectionsOf(key).length > 1) { open[id] = false; save(); render(); return; }
      closeTab(key);
    },
    windowItems() {
      // A row a tab (its sections together), by the tab's word, in the panels' order.
      const seen = new Set<string>();
      const out: { id: string; key: string; title: string; docked: boolean }[] = [];
      for (const m of sorted()) {
        if (!available(m.panel) || m.panel.dock === 'workspace' || m.panel.movable === false || m.panel.id === options.viewportId) continue;
        const key = dockTabKeyOf(m.panel);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ id: m.panel.id, key, title: tabLabel(key), docked: !closed[key] && !!groupOf(key) });
      }
      return out;
    },
    closeTabOf(id) {
      const m = mounted.get(id);
      if (m && m.panel.dock !== 'workspace') closeTab(dockTabKeyOf(m.panel));
    },
    floatTabOf(id, rect) {
      const m = mounted.get(id);
      if (!m || m.panel.dock === 'workspace') return;
      const key = dockTabKeyOf(m.panel);
      if (closed[key] !== undefined || !groupOf(key)) shell.reveal(id);
      floatTab(key, rect);
    },
    dockTabOf(id) {
      const m = mounted.get(id);
      if (m) dockTabHome(dockTabKeyOf(m.panel));
    },
    dockBeside(id, target, zone) {
      const m = mounted.get(id), t = mounted.get(target);
      if (!m || !t || m.panel.movable === false) return;
      const key = dockTabKeyOf(m.panel), at = dockTabKeyOf(t.panel);
      if (key === at || key === viewportKey) return;
      if (closed[key] !== undefined || !groupOf(key)) shell.reveal(id);
      const g = groupOf(at);
      if (g) dock(key, g, zone);
    },
    isFloating(id) {
      const m = mounted.get(id);
      return !!m && !!floatOf(groupOf(dockTabKeyOf(m.panel)));
    },
    isOpen(id) {
      const m = mounted.get(id);
      if (!m) return false;
      if (m.panel.dock === 'workspace') return workspaceOpen === id;
      const g = groupOf(dockTabKeyOf(m.panel));
      return !!g && activeOf(g) === dockTabKeyOf(m.panel) && sectionOpen(m);
    },
    back: () => closeWorkspace(),
    padInput(input) {
      const active = doc.activeElement;
      if (!active || active === doc.body || !workbench.contains(active)) return false;
      if (input === 'back') { (active as HTMLElement).blur?.(); return true; }
      const groupEl = active.closest<HTMLElement>('.fx-dg-group');
      const g = allGroups().find((x) => x.id === groupEl?.dataset['dockGroup']);
      if ((input === 'prevSection' || input === 'nextSection') && g) {
        const live = liveTabs(g);
        const at = live.indexOf(activeOf(g) ?? '');
        const next = live[(at + (input === 'nextSection' ? 1 : live.length - 1) + live.length) % live.length];
        if (next) { activate(g, next); focusTab(next); }
        return true;
      }
      const m = [...mounted.values()].find((x) => x.host.contains(active));
      return !!m && m.shown && (m.instance.pad?.(input) ?? false);
    },
    padTo(id, input) {
      const m = mounted.get(id);
      return !!m && m.shown && (m.instance.pad?.(input) ?? false);
    },
    isShown: (id) => mounted.get(id)?.shown ?? false,
    layoutOf: () => 'tabs',
    tabOf: () => null,
    moveTab(_from, tab, to) {
      // The zone shell's move (a tab group to a dock): that tab to the dock's home group.
      const home = options.defaults.homes[to];
      const g = groupsOf(root).find((x) => x.id === home);
      if (!g || !sectionsOf(tab).length || sectionsOf(tab).some((m) => m.panel.movable === false)) return;
      dock(tab, g, 'center');
    },
    layoutSnapshot() {
      return layoutText();
    },
    restoreLayout(snapshot) {
      type Raw = { v?: unknown; root?: unknown; closed?: unknown; open?: unknown; floats?: unknown } | null;
      const raw = ((): Raw => { try { return JSON.parse(snapshot) as Raw; } catch { return null; } })();
      if (!raw || raw.v !== 2 || !nodeOk(raw.root)) return false;
      const rec = (v: unknown, ok: (x: unknown) => boolean): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => ok(x))) : {});
      // The windows popped out now stay open through it (the Forge's owner (OT.R112), 2026-12-01: "when I change modes, the popup windows
      // close"): a pop-out is the viewer's, not a layout's -- its panels taken out of the layout put in, kept in it.
      const keep = floats.filter((f) => f.popped);
      root = normalize(clone(raw.root)) ?? clone(options.defaults.root);
      floats = floatsOf(raw.floats);
      for (const k of Object.keys(closed)) delete closed[k];
      for (const k of Object.keys(open)) delete open[k];
      Object.assign(closed, rec(raw.closed, (x) => typeof x === 'string'));
      Object.assign(open, rec(raw.open, (x) => typeof x === 'boolean'));
      for (const f of keep) {
        for (const g of groupsOf(f.root)) for (const k of g.tabs) { takeOut(k); delete closed[k]; }
        floats.push(f);
      }
      if (keep.length) { tidyFloats(); root = normalize(root) ?? clone(options.defaults.root); }
      // A panel the snapshot does not know (registered since), neither docked nor closed in it: put where it belongs.
      for (const m of mounted.values()) {
        const key = dockTabKeyOf(m.panel);
        if (m.panel.dock !== 'workspace' && !groupOf(key) && !(key in closed)) { if (m.panel.startsClosed) closed[key] = ''; else place(key, m.panel.dock); }
      }
      save();
      render();
      return true;
    },
    resetLayout() {
      root = clone(options.defaults.root);
      floats = [];
      for (const k of Object.keys(closed)) delete closed[k];
      for (const k of Object.keys(open)) delete open[k];
      for (const m of mounted.values()) {
        const key = dockTabKeyOf(m.panel);
        if (m.panel.dock !== 'workspace' && !groupOf(key)) { if (m.panel.startsClosed) closed[key] = ''; else place(key, m.panel.dock); }
      }
      save();
      render();
    },
  };
  return shell;
}
