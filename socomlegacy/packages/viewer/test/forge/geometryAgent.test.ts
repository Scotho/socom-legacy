import { describe, expect, it, vi } from 'vitest';
import { FORGE_EXAMPLES, FORGE_OPERATIONS, GEOMETRY_LAYERS, GEOMETRY_MODES, GEOMETRY_SHAPES, GEOMETRY_TOOLS, OPERATION_MANUAL, OPERATIONS, validateSchema } from '@s2u/forge-agent-protocol';
import { ForgeAgentError } from '../../src/forge/agent/api';
import {
  AGENT_GEOMETRY_LAYERS, AGENT_GEOMETRY_MODES, AGENT_GEOMETRY_OPERATIONS, AGENT_GEOMETRY_SHAPES, AGENT_GEOMETRY_TOOLS, edgeKeyOf, runAgentGeometry,
  type AgentGeometryResult, type AgentGeometryState, type ForgeAgentGeometry,
} from '../../src/forge/agent/geometry';

/**
 * A browser adaptation (FG.R2): the agent's Geometry mode operations (`../../src/forge/agent/geometry`) -- their schemas
 * in the protocol, the vocabulary the protocol publishes held equal to the editor's, and the checks made before a
 * button is pressed. Driven by a fake editor: no page, no scene, no disc.
 */
function fake(active = true) {
  const state: AgentGeometryState = {
    active, layer: 'geometry', tool: 'select', mode: 'object',
    objects: [{ id: 'geo:1', name: 'Box', kind: 'box', min: [0, 0, 0], max: [10, 10, 10] }],
    selection: { mode: 'object', objects: [], items: [] },
  };
  const result = (): AgentGeometryResult => ({ changed: true, said: null, warned: false, state });
  const g: ForgeAgentGeometry = {
    state: vi.fn(() => state), mesh: vi.fn((id: string) => (id === 'geo:1' ? { id, verts: [0, 0, 0], faces: [[0, 1, 2]], textures: ['wall01'], displacements: [], colours: [null] } : null)),
    setMode: vi.fn(result), create: vi.fn(result), select: vi.fn(result), tool: vi.fn(result), move: vi.fn(result), transform: vi.fn(result),
    textures: vi.fn(async () => ({ map: 'MP2', items: [
      { asset: 'texture.MP2:wall01', name: 'wall01', library: 'mp2', scope: 'own', kind: 'world' },
      { asset: 'texture.MP2:floor02', name: 'floor02', library: 'mp2', scope: 'own', kind: 'world' },
      { asset: 'texture.MP2:wall03', name: 'Wall03', library: 'mp2', scope: 'own', kind: 'world' },
    ] })),
    texture: vi.fn(async () => result()), sculpt: vi.fn(result), vertexPaint: vi.fn(result),
    measure: vi.fn(() => ({ distance: 5, height: 1, flat: 4.9 })),
    metresPerUnit: vi.fn(() => 0.1),
    groundBelow: vi.fn((at: [number, number, number]) => [at[0], 0, at[2]] as [number, number, number]),
  };
  return { g, state };
}
const refused = (f: () => unknown): ForgeAgentError => {
  try { f(); } catch (e) { expect(e).toBeInstanceOf(ForgeAgentError); return e as ForgeAgentError; }
  throw new Error('not refused');
};

describe('geometry operations in the protocol', () => {
  it('publishes each with its example passing its own schema; the reads (geometry and its textures) inspect, the rest edit', () => {
    const reads = new Set(['geometry.read', 'geometry.textures']);
    for (const name of AGENT_GEOMETRY_OPERATIONS) {
      const def = FORGE_OPERATIONS.find((o) => o.name === name);
      expect(def, name).toBeDefined();
      expect(def!.permission, name).toBe(reads.has(name) ? 'inspect' : 'edit');
      expect(() => validateSchema((FORGE_EXAMPLES as Record<string, unknown>)[name], def!.inputSchema)).not.toThrow();
    }
  });

  it('reads through forge.geometry and forge.textures, and edits through forge.edit', () => {
    expect(OPERATIONS['forge.geometry']).toMatchObject({ permission: 'inspect', surfaces: ['forge-editor'], mutation: false });
    expect(OPERATION_MANUAL['forge.geometry']!.runs).toEqual(['geometry.read']);
    expect(OPERATION_MANUAL['forge.textures']!.runs).toEqual(['geometry.textures']);
    const nested = OPERATION_MANUAL['forge.edit']!.nested ?? {};
    for (const name of AGENT_GEOMETRY_OPERATIONS.filter((n) => n !== 'geometry.read' && n !== 'geometry.textures')) expect(Object.keys(nested)).toContain(name);
  });

  it('publishes the same shapes, tools, modes and layers the editor runs', () => {
    expect([...GEOMETRY_SHAPES].sort()).toEqual([...AGENT_GEOMETRY_SHAPES].sort());
    expect([...GEOMETRY_TOOLS]).toEqual([...AGENT_GEOMETRY_TOOLS]);
    expect([...GEOMETRY_MODES]).toEqual([...AGENT_GEOMETRY_MODES]);
    expect([...GEOMETRY_LAYERS]).toEqual([...AGENT_GEOMETRY_LAYERS]);
    expect(AGENT_GEOMETRY_SHAPES).not.toContain('polygon');           // clicked point by point: no two corners
    for (const lineTool of ['clip', 'mirror', 'knife']) expect(AGENT_GEOMETRY_TOOLS as readonly string[]).not.toContain(lineTool);
  });
});

describe('runAgentGeometry', () => {
  it('reads the state, or one object\'s mesh, and refuses an absent id', () => {
    const { g, state } = fake();
    expect(runAgentGeometry(g, 'geometry.read', {})).toBe(state);
    expect(runAgentGeometry(g, 'geometry.read', { id: 'geo:1' })).toMatchObject({ id: 'geo:1', faces: [[0, 1, 2]] });
    expect(refused(() => runAgentGeometry(g, 'geometry.read', { id: 'geo:9' })).code).toBe('NOT_FOUND');
  });

  it('refuses every edit but the mode while Geometry mode is off', () => {
    const { g } = fake(false);
    expect(refused(() => runAgentGeometry(g, 'geometry.tool', { tool: 'extrude' })).code).toBe('GEOMETRY_OFF');
    expect(g.tool).not.toHaveBeenCalled();
    runAgentGeometry(g, 'geometry.mode', { on: true, layer: 'collision' });
    expect(g.setMode).toHaveBeenCalledWith(true, 'collision');
  });

  it('creates from two plan corners at level y (0 when absent) and refuses a flat footprint', () => {
    const { g } = fake();
    runAgentGeometry(g, 'geometry.create', { shape: 'block', from: [0, 0], to: [40, 20], height: 30 });
    expect(g.create).toHaveBeenCalledWith('block', [0, 0], [40, 20], 0, 30, {});
    expect(refused(() => runAgentGeometry(g, 'geometry.create', { shape: 'block', from: [0, 0], to: [0, 20], height: 30 })).code).toBe('INVALID_ARGUMENT');
  });

  it('selects by index, edges as the editor keys them, and refuses an unknown object or a malformed item', () => {
    const { g } = fake();
    runAgentGeometry(g, 'geometry.select', { mode: 'edge', picks: [{ id: 'geo:1', items: ['7_3', '1-2'] }] });
    expect(g.select).toHaveBeenCalledWith('edge', [{ id: 'geo:1', items: ['3_7', '1_2'] }]);
    expect(refused(() => runAgentGeometry(g, 'geometry.select', { mode: 'face', picks: [{ id: 'geo:9', items: [0] }] })).code).toBe('NOT_FOUND');
    expect(refused(() => runAgentGeometry(g, 'geometry.select', { mode: 'face', picks: [{ id: 'geo:1', items: ['0_1'] }] })).code).toBe('INVALID_ARGUMENT');
    expect(refused(() => runAgentGeometry(g, 'geometry.select', { mode: 'face', picks: [{ id: 'geo:1' }] })).code).toBe('INVALID_ARGUMENT');
    runAgentGeometry(g, 'geometry.select', { mode: 'object', picks: [] });
    expect(g.select).toHaveBeenLastCalledWith('object', []);
  });

  it('runs the sculpt brush along points, refusing a zero direction and a move with no lift', () => {
    const { g } = fake();
    runAgentGeometry(g, 'geometry.sculpt', { mode: 'raise', points: [[0, 0, 0], [5, 0, 0]], radius: 2, direction: [0, 1, 0] });
    expect(g.sculpt).toHaveBeenCalledWith({ mode: 'raise', points: [[0, 0, 0], [5, 0, 0]], radius: 2, direction: [0, 1, 0] });
    expect(refused(() => runAgentGeometry(g, 'geometry.sculpt', { mode: 'raise', points: [[0, 0, 0]], direction: [0, 0, 0] })).code).toBe('INVALID_ARGUMENT');
    expect(refused(() => runAgentGeometry(g, 'geometry.sculpt', { mode: 'move', points: [[0, 0, 0]] })).code).toBe('INVALID_ARGUMENT');
    expect(g.sculpt).toHaveBeenCalledTimes(1);
  });

  it('runs the vertex paint brush along points, and textures the faces at points or the selection', async () => {
    const { g } = fake();
    runAgentGeometry(g, 'geometry.vertexpaint', { points: [[1, 2, 3]], rgb: [255, 0, 0], smooth: false });
    expect(g.vertexPaint).toHaveBeenCalledWith({ points: [[1, 2, 3]], rgb: [255, 0, 0], smooth: false });
    await runAgentGeometry(g, 'geometry.texture', { texture: 'texture.MP2:wall01', points: [[0, 0, 0]] });
    expect(g.texture).toHaveBeenLastCalledWith('texture.MP2:wall01', [[0, 0, 0]]);
    await runAgentGeometry(g, 'geometry.texture', { texture: 'texture.MP2:wall01' });
    expect(g.texture).toHaveBeenLastCalledWith('texture.MP2:wall01', undefined);
  });

  it('passes a tool\'s settings, a move\'s delta and a transform on to the editor', () => {
    const { g } = fake();
    runAgentGeometry(g, 'geometry.tool', { tool: 'bevel', settings: { width: 2, segments: 3 } });
    expect(g.tool).toHaveBeenCalledWith('bevel', { width: 2, segments: 3 });
    runAgentGeometry(g, 'geometry.move', { delta: [0, 5, 0] });
    expect(g.move).toHaveBeenCalledWith([0, 5, 0]);
    runAgentGeometry(g, 'geometry.transform', { part: 'rotation', value: [0, 90, 0] });
    expect(g.transform).toHaveBeenCalledWith('rotation', [0, 90, 0]);
  });

  it('lists textures by part of a name, paged, before Geometry mode is on', async () => {
    const { g } = fake(false);
    const page = await runAgentGeometry(g, 'geometry.textures', { query: 'WALL', limit: 1 }) as { total: number; items: { asset: string }[] };
    expect(page.total).toBe(2);
    expect(page.items.map((t) => t.asset)).toEqual(['texture.MP2:wall01']);
    const next = await runAgentGeometry(g, 'geometry.textures', { query: 'wall', offset: 1 }) as { items: { asset: string }[] };
    expect(next.items.map((t) => t.asset)).toEqual(['texture.MP2:wall03']);
  });

  it('lays a texture by its asset id and refuses a bare name', async () => {
    const { g } = fake();
    await runAgentGeometry(g, 'geometry.texture', { texture: 'texture.MP2:wall01' });
    expect(g.texture).toHaveBeenCalledWith('texture.MP2:wall01', undefined);   // no points: the selected faces
    expect(refused(() => runAgentGeometry(g, 'geometry.texture', { texture: 'wall01' })).code).toBe('INVALID_ARGUMENT');
  });

  it('keys an edge with its lower point first', () => {
    expect(edgeKeyOf('9_2')).toBe('2_9');
    expect(edgeKeyOf('2-9')).toBe('2_9');
  });
});
