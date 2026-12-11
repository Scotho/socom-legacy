// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeAgentApi } from '../../src/forge/agent/api';
import type { ForgePageContext, ForgeStore } from '../../src/forge/shell/context';
import { createDockShell, type DockNode } from '../../src/forge/shell/dockShell';
import type { ForgePanel, ForgeShellPage } from '../../src/forge/shell/panel';

/**
 * Floating windows (the Forge's owner (OT.R112), 2026-12-01: "make every docking window able to be both dockable and floating, I should
 * be able to snap it off and float it in the window and vice versa"; a browser adaptation, FG.R2): a tab floated is a
 * group of its own outside the tree, drawn as a window over the workbench, docked back to where it came from; floats are
 * kept with the layout; a panel may open floating (the UV Editor) and start closed.
 */
const KEY = 'test-dock-float';

const memoryStore = (): ForgeStore => {
  const data = new Map<string, string>();
  return { get: (k) => data.get(k) ?? null, set: (k, v) => { data.set(k, v); } };
};

const panel = (id: string, over: Partial<ForgePanel> = {}): ForgePanel => ({
  id, title: id.toUpperCase(), dock: 'right', order: 10, defaultOpen: true, padLegend: [],
  mount: (host) => { host.append(document.createElement('div')); return { dispose: () => undefined }; },
  ...over,
});

function build(store: ForgeStore = memoryStore(), extra: ForgePanel[] = []): { shell: ForgeShellPage; workbench: HTMLElement; setMaximized(on: boolean): void } {
  const workbench = document.createElement('div');
  document.body.append(workbench);
  let shell: ForgeShellPage | null = null;
  let maximized = false;
  const context: ForgePageContext = {
    get forge(): ForgeAgentApi { throw new Error('no facade in this rig'); },
    ui: { notify: vi.fn(), toast: vi.fn(), reveal: (id) => shell?.reveal(id), collapse: (id) => shell?.collapse(id) },
    state: () => ({ surface: 'build', canEdit: true, canPlace: true, reason: null, revision: 0 }),
    store, doc: document,
  };
  const root: DockNode = {
    kind: 'split', dir: 'row', sizes: [0.6, 0.4], children: [
      { kind: 'group', id: 'g-view', tabs: ['viewport'], active: 'viewport' },
      { kind: 'group', id: 'g-side', tabs: ['inspector', 'outliner'], active: 'inspector' },
    ],
  };
  shell = createDockShell({ doc: document, workbench, context, store, storeKey: KEY, viewportId: 'viewport',
    defaults: { root, homes: { center: 'g-view', right: 'g-side' } }, maximized: () => maximized });
  shell.register(panel('viewport', { dock: 'center', movable: false, order: 0 }));
  shell.register(panel('inspector', { order: 10 }));
  shell.register(panel('outliner', { order: 20 }));
  for (const p of extra) shell.register(p);
  return { shell, workbench, setMaximized: (on) => { maximized = on; } };
}

const hostOf = (wb: HTMLElement, id: string): HTMLElement => wb.querySelector<HTMLElement>(`[data-forge-panel="${id}"]`)!;
const inFloat = (wb: HTMLElement, id: string): boolean => !!hostOf(wb, id).closest('.fx-dg-float');
const inTree = (wb: HTMLElement, id: string): boolean => !!hostOf(wb, id).closest('.fx-dg-root');

describe('floating windows (dockShell)', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  it('a tab floated is drawn in a window of its own, out of the tree, still shown', () => {
    const { shell, workbench } = build();
    shell.floatTabOf!('inspector');
    expect(shell.isFloating!('inspector')).toBe(true);
    expect(inFloat(workbench, 'inspector')).toBe(true);
    expect(inTree(workbench, 'inspector')).toBe(false);
    expect(shell.isShown('inspector')).toBe(true);
    // Its old group shows the tab left behind.
    expect(inTree(workbench, 'outliner')).toBe(true);
    expect(shell.isShown('outliner')).toBe(true);
  });

  it('docked again, it goes back to the group it came from', () => {
    const { shell, workbench } = build();
    shell.floatTabOf!('inspector');
    shell.dockTabOf!('inspector');
    expect(shell.isFloating!('inspector')).toBe(false);
    expect(inTree(workbench, 'inspector')).toBe(true);
    expect(workbench.querySelector('.fx-dg-float')).toBeNull();
    // PR #6 (the Forge's owner, OT.R112), 2026-12-06: the inactive tab's host waits in the stash (dockShell.ts tabBody draws the
    // active tab's only), so the group is read off the docked inspector's host: g-side, the group it came from.
    const group = hostOf(workbench, 'inspector').closest<HTMLElement>('.fx-dg-group[data-dock-group="g-side"]') ?? null;
    expect(workbench.querySelector(`.fx-dg-group[data-dock-group="g-side"] [data-forge-tab="inspector"]`)).not.toBeNull();
    expect(group).not.toBeNull();
  });

  it('the float window docks with its Dock button, and its close closes the tab (Window opens it again)', () => {
    const { shell, workbench } = build();
    shell.floatTabOf!('inspector');
    workbench.querySelector<HTMLButtonElement>('.fx-dg-float [data-float-dock]')!.click();
    expect(shell.isFloating!('inspector')).toBe(false);
    shell.floatTabOf!('inspector');
    workbench.querySelector<HTMLButtonElement>('.fx-dg-float [data-float-close]')!.click();
    expect(shell.isShown('inspector')).toBe(false);
    shell.reveal('inspector');
    expect(inFloat(workbench, 'inspector'), 'back where it was closed: floating').toBe(true);
  });

  it('floats are kept: a new shell on the same store draws them floating, at their place', () => {
    const store = memoryStore();
    const a = build(store);
    a.shell.floatTabOf!('outliner', { x: 40, y: 50, width: 300, height: 200 });
    a.shell.dispose();
    document.body.replaceChildren();
    const b = build(store);
    expect(inFloat(b.workbench, 'outliner')).toBe(true);
    const el = b.workbench.querySelector<HTMLElement>('.fx-dg-float')!;
    expect(el.style.width).toBe('300px');
    expect(el.style.height).toBe('200px');
  });

  it('a layout snapshot carries its floats, and a reset docks every tab again', () => {
    const { shell, workbench } = build();
    shell.floatTabOf!('outliner');
    const snap = shell.layoutSnapshot!();
    shell.resetLayout();
    expect(shell.isFloating!('outliner')).toBe(false);
    expect(shell.restoreLayout!(snap)).toBe(true);
    expect(inFloat(workbench, 'outliner')).toBe(true);
  });

  it('a panel that opens floating starts closed, and opens in a window', () => {
    const { shell, workbench } = build(memoryStore(), [panel('uv', { title: 'UV Editor', startsClosed: true, float: { width: 520, height: 480 } })]);
    expect(shell.isShown('uv')).toBe(false);
    expect(hostOf(workbench, 'uv').closest('.fx-dg-stash')).not.toBeNull();
    shell.reveal('uv');
    expect(inFloat(workbench, 'uv')).toBe(true);
    expect(shell.isShown('uv')).toBe(true);
    expect(workbench.querySelector<HTMLElement>('.fx-dg-float')!.style.width).toBe('520px');
    // Docked like any other: then it lives in the tree.
    shell.dockTabOf!('uv');
    expect(inTree(workbench, 'uv')).toBe(true);
  });

  // The Forge's owner (OT.R112), 2026-12-01: "I also want to be able to have multiple panels/tab in a floating window".
  it('a floating window takes more tabs, and panels side by side, each its own group with a sash between', () => {
    const { shell, workbench } = build();
    shell.floatTabOf!('inspector');
    shell.dockBeside!('outliner', 'inspector', 'center');
    expect(shell.isFloating!('outliner')).toBe(true);
    const win = (): HTMLElement => workbench.querySelector<HTMLElement>('.fx-dg-float')!;
    expect(workbench.querySelectorAll('.fx-dg-float')).toHaveLength(1);
    expect(win().querySelector('[data-forge-tab="inspector"]')).not.toBeNull();
    expect(win().querySelector('[data-forge-tab="outliner"]')).not.toBeNull();
    // Beside it, not a tab: two groups in the one window, a sash between.
    shell.dockBeside!('outliner', 'inspector', 'right');
    expect(workbench.querySelectorAll('.fx-dg-float')).toHaveLength(1);
    expect(win().querySelectorAll('.fx-dg-group')).toHaveLength(2);
    expect(win().querySelector('.fx-dg-sash')).not.toBeNull();
    expect(shell.isShown('inspector') && shell.isShown('outliner')).toBe(true);
  });

  it('a window of several panels is kept; one tab docks back alone, Dock takes the whole window', () => {
    const store = memoryStore();
    const a = build(store);
    a.shell.floatTabOf!('inspector');
    a.shell.dockBeside!('outliner', 'inspector', 'bottom');
    a.shell.dispose();
    document.body.replaceChildren();
    const b = build(store);
    expect(b.workbench.querySelectorAll('.fx-dg-float .fx-dg-group')).toHaveLength(2);
    b.shell.dockTabOf!('outliner');
    expect(b.shell.isFloating!('outliner')).toBe(false);
    expect(b.shell.isFloating!('inspector'), 'the other stays floating').toBe(true);
    b.shell.dockBeside!('outliner', 'inspector', 'center');
    b.workbench.querySelector<HTMLButtonElement>('.fx-dg-float [data-float-dock]')!.click();
    expect(b.shell.isFloating!('inspector')).toBe(false);
    expect(b.shell.isFloating!('outliner')).toBe(false);
    expect(b.workbench.querySelector('.fx-dg-float')).toBeNull();
  });

  // The Forge's owner (OT.R112), 2026-12-01: "a little popup button on the floating windows ... the user have to explicitly do it".
  it('a float pops out into a window of its own, and comes back as a float when that closes', () => {
    const heard = new Map<string, () => void>();
    const popDoc = document.implementation.createHTMLDocument('pop');
    const popWin = {
      document: popDoc, closed: false,
      addEventListener: (type: string, fn: () => void) => { heard.set(type, fn); },
      removeEventListener: vi.fn(), focus: vi.fn(), close: vi.fn(),
    } as unknown as Window;
    const open = vi.spyOn(window, 'open').mockReturnValue(popWin);
    const { shell, workbench } = build(memoryStore(), [
      panel('uv', { title: 'UV Editor', startsClosed: true, float: { width: 500, height: 400 } }),
      panel('fixed', { title: 'Fixed', order: 30, popOut: false }),
    ]);
    shell.floatTabOf!('inspector');
    shell.floatTabOf!('fixed');
    shell.reveal('uv');
    const floats = [...workbench.querySelectorAll<HTMLElement>('.fx-dg-float')];
    const uvFloat = floats.find((f) => f.querySelector('[data-forge-tab="uv"]'))!;
    const inspFloat = floats.find((f) => f.querySelector('[data-forge-tab="inspector"]'))!;
    const fixedFloat = floats.find((f) => f.querySelector('[data-forge-tab="fixed"]'))!;
    // Every floating window pops out (the Forge's owner (OT.R112), 2026-12-01: "genericaly all windows that are floating"), but one
    // whose panel says it cannot.
    expect(inspFloat.querySelector('[data-float-pop]')).not.toBeNull();
    expect(fixedFloat.querySelector('[data-float-pop]'), 'a panel that cannot work in a window of its own').toBeNull();
    uvFloat.querySelector<HTMLButtonElement>('[data-float-pop]')!.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(popDoc.body.querySelector('[data-forge-panel="uv"]'), 'its panel in the window').not.toBeNull();
    expect(workbench.querySelector('[data-forge-tab="uv"]'), 'no longer over the workbench').toBeNull();
    expect(shell.isShown('uv')).toBe(true);
    // The window closed: back over the workbench, floating.
    heard.get('pagehide')!();
    expect(workbench.querySelector('.fx-dg-float [data-forge-panel="uv"]')).not.toBeNull();
    open.mockRestore();
  });

  // The Forge's owner (OT.R112), 2026-12-01: "when I change modes, the popup windows close".
  it('a popped-out window stays open through another layout put in (a mode change), its panel still in it', () => {
    const popDoc = document.implementation.createHTMLDocument('pop');
    const popWin = {
      document: popDoc, closed: false,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), focus: vi.fn(), close: vi.fn(),
    } as unknown as Window;
    const open = vi.spyOn(window, 'open').mockReturnValue(popWin);
    const { shell, workbench } = build();
    const otherMode = shell.layoutSnapshot!();                  // the other mode's layout: the inspector docked
    shell.floatTabOf!('inspector');
    workbench.querySelector<HTMLButtonElement>('.fx-dg-float [data-float-pop]')!.click();
    expect(popDoc.body.querySelector('[data-forge-panel="inspector"]')).not.toBeNull();
    expect(shell.restoreLayout!(otherMode)).toBe(true);
    expect(popWin.close).not.toHaveBeenCalled();
    expect(popDoc.body.querySelector('[data-forge-panel="inspector"]'), 'still in its window').not.toBeNull();
    expect(workbench.querySelector('[data-forge-tab="inspector"]'), 'not docked as well').toBeNull();
    expect(shell.isShown('inspector')).toBe(true);
    open.mockRestore();
  });

  it('the viewport never floats, and the viewport alone (a match) hides the floats', () => {
    const r = build();
    r.shell.floatTabOf!('viewport');
    expect(r.shell.isFloating!('viewport')).toBe(false);
    r.shell.floatTabOf!('inspector');
    r.setMaximized(true);
    r.shell.frame(0.016, 1);
    expect(r.shell.isShown('inspector')).toBe(false);
    r.setMaximized(false);
    r.shell.frame(0.016, 2);
    expect(r.shell.isShown('inspector')).toBe(true);
    expect(inFloat(r.workbench, 'inspector')).toBe(true);
  });
});
