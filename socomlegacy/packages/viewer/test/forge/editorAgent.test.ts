// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FORGE_EXAMPLES, FORGE_OPERATIONS, validateSchema } from '@s2u/forge-agent-protocol';
import { AGENT_EDITOR_OPERATIONS, runAgentEditorOp, type ForgeAgentEditorOps } from '../../src/forge/agent/editorOps';
import { readControls, workControl } from '../../src/forge/agent/controls';
import { AGENT_STROKE_STEP_PX, screenPoints, strokePath } from '../../src/forge/agent/pointer';
import { commandKeyEvent, isShortcut } from '../../src/forge/shortcuts';

describe('the editor operations (browser adaptation, FG.R2)', () => {
  it('the protocol names each one, and its example validates', () => {
    for (const name of AGENT_EDITOR_OPERATIONS) {
      const def = FORGE_OPERATIONS.find((o) => o.name === name);
      expect(def, name).toBeDefined();
      expect(() => validateSchema((FORGE_EXAMPLES as Record<string, unknown>)[name], def!.inputSchema)).not.toThrow();
    }
  });

  it('a command-naming key event is its command and no other, bound or not', () => {
    const e = commandKeyEvent('geo.bevel');
    expect(isShortcut('geo.bevel', e)).toBe(true);
    expect(isShortcut('geo.inset', e)).toBe(false);
  });

  it('assets.browse filters and pages the tab', async () => {
    const tiles = Array.from({ length: 30 }, (_, i) => ({ id: `door.MP2:d${i}`, name: i % 2 ? `door ${i}` : `gate ${i}`, meta: '' }));
    const ops = { tiles: async () => tiles, paletteMap: () => 'MP2' } as unknown as ForgeAgentEditorOps;
    const out = await runAgentEditorOp(ops, 'assets.browse', { tab: 'door', query: 'door', offset: 2, limit: 3 }) as { total: number; items: { asset: string }[]; map: string };
    expect(out.total).toBe(15);
    expect(out.items.map((i) => i.asset)).toEqual(['door.MP2:d5', 'door.MP2:d7', 'door.MP2:d9']);
    expect(out.map).toBe('MP2');
  });

  it('asset.place takes tab only for a ladder', async () => {
    const ops = { place: async () => ({ said: 'ok' }) } as unknown as ForgeAgentEditorOps;
    await expect(runAgentEditorOp(ops, 'asset.place', { asset: 'x', at: [0, 0, 0], tab: 'door' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(runAgentEditorOp(ops, 'asset.place', { asset: 'x', at: [0, 0, 0], tab: 'ladder' })).resolves.toEqual({ said: 'ok' });
  });
});

describe('the controls (browser adaptation, FG.R2)', () => {
  const panel = (): HTMLElement => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-tool-name="Scatter">
        <div class="row"><span>Radius</span><input type="number" min="1" max="200" value="40"></div>
        <div class="row"><label><input type="checkbox"> Align to surface</label></div>
        <div class="row"><span>Mode</span><select><option value="add">Add</option><option value="erase">Erase</option></select></div>
      </div>
      <div hidden data-tool-name="Clip"><div class="row"><span>Keep</span><input type="number" value="0"></div></div>
      <button aria-pressed="false" aria-label="Paint">P</button>`;
    document.body.append(root);
    return root;
  };

  it('reads the drawn controls, keyed by section and label, the hidden ones left out', () => {
    const keys = readControls({ panel: panel() }).map((c) => c.control.key);
    expect(keys).toContain('panel/scatter/radius');
    expect(keys).toContain('panel/scatter/align to surface');
    expect(keys).toContain('panel/scatter/mode');
    expect(keys.some((k) => k.includes('keep'))).toBe(false);
  });

  it('works a field, a box, a list and a toggle as a hand does', () => {
    const root = panel();
    const heard: string[] = [];
    root.addEventListener('change', (e) => heard.push((e.target as HTMLElement).tagName));
    expect(workControl({ panel: root }, 'radius', 64).value).toBe(64);
    expect(workControl({ panel: root }, 'align to surface', true).value).toBe(true);
    expect(workControl({ panel: root }, 'panel/scatter/mode', 'Erase').value).toBe('erase');
    const paint = root.querySelector('button')!;
    paint.addEventListener('click', () => paint.setAttribute('aria-pressed', 'true'));
    expect(workControl({ panel: root }, 'paint', true).pressed).toBe(true);
    expect(workControl({ panel: root }, 'paint', true).pressed).toBe(true);   // already on: not pressed again
    expect(heard).toContain('INPUT');
    expect(heard).toContain('SELECT');
  });

  it('reads a paint tab\'s state and presses it only when off', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div role="group" aria-label="Select"><button aria-selected="true" class="is-on">Select</button><button aria-selected="false">Paint</button></div>';
    document.body.append(root);
    const [select, paint] = Array.from(root.querySelectorAll('button'));
    let clicks = 0;
    paint!.addEventListener('click', () => { clicks++; paint!.setAttribute('aria-selected', 'true'); select!.setAttribute('aria-selected', 'false'); });
    const read = readControls({ toolbar: root });
    expect(read.map((c) => [c.control.label, c.control.kind, c.control.pressed])).toEqual([['Select', 'toggle', true], ['Paint', 'toggle', false]]);
    expect(workControl({ toolbar: root }, 'paint', true).pressed).toBe(true);
    expect(workControl({ toolbar: root }, 'paint', true).pressed).toBe(true);
    expect(clicks).toBe(1);
  });

  it('refuses a value out of a list', () => {
    expect(() => workControl({ panel: panel() }, 'panel/scatter/mode', 'paint')).toThrow(/no option/);
  });
});

describe('the pointer (browser adaptation, FG.R2)', () => {
  it('cuts a stroke so no two moves are further apart than the step', () => {
    const path = strokePath([{ x: 0, y: 0 }, { x: 60, y: 0 }]);
    expect(path[0]).toEqual({ x: 0, y: 0 });
    expect(path[path.length - 1]).toEqual({ x: 60, y: 0 });
    for (let i = 1; i < path.length; i++) expect(path[i]!.x - path[i - 1]!.x).toBeLessThanOrEqual(AGENT_STROKE_STEP_PX + 1e-9);
  });

  it('refuses a world point out of view and maps a screen point onto the viewport', () => {
    const input = document.createElement('div');
    input.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 100, right: 300, bottom: 150, x: 100, y: 50, toJSON: () => ({}) });
    const host = { input, project: () => null, frame: async () => {} };
    expect(() => screenPoints(host, { points: [[0, 0, 0]] })).toThrow(/not in the view/);
    expect(screenPoints(host, { points: [[0, 0]], space: 'screen' })).toEqual([{ x: 200, y: 100 }]);
  });
});
