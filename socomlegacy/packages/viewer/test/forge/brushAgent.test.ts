// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Object3D, Quaternion, Scene, Vector3 } from 'three';
import type { AiLoc } from '@s2u/scene';
import { FORGE_OPERATIONS } from '@s2u/forge-agent-protocol';
import { ScatterBrush, SCATTER_ASSETS_KEY } from '../../src/forge/scatterBrush';
import { AiPaintTool } from '../../src/forge/aiPaint';
import { AGENT_BRUSH_OPERATIONS, runAgentBrush } from '../../src/forge/agent/brushes';
import { PlaceTool, PLACE_ASSETS_KEY, placeDraw, placeSettingsOf, PLACE_DEFAULTS } from '../../src/forge/placeTool';

/**
 * The Scatter brush's and the AI Navigation paint brush's agent operations (2026-12-13: "Yes, add them"; FG.R2, a browser
 * adaptation): each brush's own stroke code run along world points, one undo step a stroke, as a person's drag is.
 */
function scatterRig(assets: string[] = ['MP2:rock']) {
  const kv = new Map<string, string>([[SCATTER_ASSETS_KEY, JSON.stringify(assets)]]);
  const placed: { asset: string; at: Vector3; clutter: boolean }[] = [];
  const objects: Object3D[] = [];
  const erased: Object3D[] = [];
  const commits: [number, number][] = [];
  const brush = new ScatterBrush({
    doc: document, input: document.createElement('div'), scene: new Scene(), say: () => undefined, active: () => true,
    surfaceAt: () => null,
    // Flat ground at y = 0 everywhere.
    surfaceBelow: (x, _y, z) => ({ point: new Vector3(x, 0, z), normal: new Vector3(0, 1, 0) }),
    nearby: (at, radius) => objects.filter((o) => !erased.includes(o) && o.position.distanceTo(at) <= radius).map((r) => ({ r, at: r.position.clone() })),
    place: async (asset, at, _q: Quaternion, _s, clutter) => { placed.push({ asset, at: at.clone(), clutter }); const o = new Object3D(); o.position.copy(at); objects.push(o); return o; },
    erase: (rs) => { erased.push(...rs); },
    // Every prop the rig placed sits in the Scatter folder.
    scattered: () => objects.filter((o) => !erased.includes(o)),
    commit: (p, e) => { commits.push([p, e]); },
    panelHost: () => document.createElement('div'),
    pieces: () => ({ used: 0, limit: 10000 }),
    read: (k) => kv.get(k) ?? null, write: (k, v) => { kv.set(k, v); },
  });
  return { brush, placed, erased, commits, kv };
}

function aiRig() {
  // A 10 x 10 grid of 10-unit cells, soil 1 everywhere.
  const soils = new Map<string, number>();
  const key = (l: AiLoc): string => `${l.map}:${l.x}:${l.z}`;
  const commits: [number, string][] = [];
  const tool = new AiPaintTool({
    doc: document, input: document.createElement('div'), scene: new Scene(), say: () => undefined, active: () => true,
    cellAt: () => null,
    cellAtWorld: ([x, , z]) => (x >= 0 && z >= 0 && x < 100 && z < 100 ? { loc: { map: 0, x: Math.floor(x / 10), z: Math.floor(z / 10) } as AiLoc, soil: 1 } : null),
    brushCells: (loc, size) => {
      const h = Math.floor(size / 2), out: { loc: AiLoc; at: [number, number, number]; size: [number, number] }[] = [];
      for (let dx = -h; dx <= h; dx++) for (let dz = -h; dz <= h; dz++) out.push({ loc: { map: loc.map, x: loc.x + dx, z: loc.z + dz } as AiLoc, at: [0, 0, 0], size: [10, 10] });
      return out;
    },
    paint: (loc, soil) => { if (soils.get(key(loc)) === soil) return false; soils.set(key(loc), soil); return true; },
    commit: (cells, label) => { commits.push([cells, label]); },
  });
  return { tool, soils, commits };
}

describe('the brushes\' agent operations', () => {
  it('are in the operation catalogue as edits', () => {
    const byName = new Map(FORGE_OPERATIONS.map((o) => [o.name as string, o]));
    expect([...AGENT_BRUSH_OPERATIONS]).toEqual(['scatter.stroke', 'scatter.clear', 'place.click', 'ai.paint']);
    for (const n of AGENT_BRUSH_OPERATIONS) expect(byName.get(n)?.permission).toBe('edit');
  });

  it('scatter.stroke paints along the points with the stroke\'s own props and settings, one edit; the brush\'s own list left as it was', async () => {
    const r = scatterRig();
    const out = await runAgentBrush({ scatter: () => r.brush, ai: () => null }, 'scatter.stroke',
      { points: [[0, 0, 0], [200, 0, 0]], assets: ['MP2:bush'], radius: 20, density: 3, spacing: 5, placeAs: 'prop' }) as { placed: number; erased: number };
    expect(out.placed).toBeGreaterThan(0);
    expect(out.placed).toBe(r.placed.length);
    expect(new Set(r.placed.map((p) => p.asset))).toEqual(new Set(['MP2:bush']));
    expect(r.placed.every((p) => !p.clutter && p.at.y === 0 && p.at.x >= -20 && p.at.x <= 220 && Math.abs(p.at.z) <= 20)).toBe(true);
    expect(r.commits).toEqual([[out.placed, 0]]);
    expect(r.brush.hasAsset('MP2:rock')).toBe(true);
    expect(r.brush.hasAsset('MP2:bush')).toBe(false);
    // Erase: every placed prop in the circle taken out, one edit.
    const gone = await runAgentBrush({ scatter: () => r.brush, ai: () => null }, 'scatter.stroke', { points: [[0, 0, 0], [200, 0, 0]], erase: true, radius: 40 }) as { erased: number };
    expect(gone.erased).toBe(out.placed);
    expect(r.commits.at(-1)).toEqual([0, out.placed]);
  });

  it('scatter.clear takes out everything in the Scatter folder, one edit; with nothing scattered, no edit', async () => {
    const r = scatterRig();
    const out = await runAgentBrush({ scatter: () => r.brush, ai: () => null }, 'scatter.stroke', { points: [[0, 0, 0], [200, 0, 0]], radius: 20, density: 3, spacing: 5 }) as { placed: number };
    expect(out.placed).toBeGreaterThan(0);
    const cleared = await runAgentBrush({ scatter: () => r.brush, ai: () => null }, 'scatter.clear', {}) as { erased: number };
    expect(cleared.erased).toBe(out.placed);
    expect(r.erased).toHaveLength(out.placed);
    expect(r.commits.at(-1)).toEqual([0, out.placed]);
    const commits = r.commits.length;
    expect(await runAgentBrush({ scatter: () => r.brush, ai: () => null }, 'scatter.clear', {})).toEqual({ erased: 0 });
    expect(r.commits).toHaveLength(commits);
  });

  it('place.click places one prop at each point as the Place tool\'s click (2026-12-16), one edit each; its settings the call\'s alone', async () => {
    const kv = new Map<string, string>([[PLACE_ASSETS_KEY, JSON.stringify(['MP2:crate'])]]);
    const placed: { asset: string; at: Vector3 | null; yaw: number | null; scale: number; clutter: boolean }[] = [];
    // Two props the layout placed, at x 0 and x 500, for the erase.
    const objects = [0, 500].map((x) => { const o = new Object3D(); o.position.set(x, 0, 0); return o; });
    const gone: Object3D[] = [];
    const erases: number[] = [];
    const tool = new PlaceTool({
      doc: document, input: document.createElement('div'), scene: new Scene(), say: () => undefined, active: () => true,
      landing: () => null,
      place: async (asset, target, yaw, scale, clutter, _align) => { placed.push({ asset, at: 'at' in target ? target.at.clone() : null, yaw, scale, clutter }); return true; },
      nearby: (at, radius) => objects.filter((o) => !gone.includes(o) && o.position.distanceTo(at) <= radius),
      erase: (rs) => { gone.push(...rs); },
      commitErase: (n) => { erases.push(n); },
      panelHost: () => document.createElement('div'),
      pieces: () => ({ used: 0, limit: 10000 }),
      read: (k) => kv.get(k) ?? null, write: (k, v) => { kv.set(k, v); },
    });
    const out = await runAgentBrush({ scatter: () => null, place: () => tool, ai: () => null }, 'place.click', { points: [[0, 0, 0], [50, 0, 10]], randomYaw: true, placeAs: 'clutter' });
    expect(out).toEqual({ placed: 2 });
    expect(placed.map((p) => [p.asset, p.at?.toArray()])).toEqual([['MP2:crate', [0, 0, 0]], ['MP2:crate', [50, 0, 10]]]);
    expect(placed.every((p) => p.yaw !== null && p.clutter && p.scale === 1)).toBe(true);
    expect(tool.settingsNow()).toEqual(PLACE_DEFAULTS);                // the panel's own left as it was
    await expect(runAgentBrush({ scatter: () => null, place: () => tool, ai: () => null }, 'place.click', { points: [[0, 0, 0]], assets: [] }))
      .rejects.toThrow(/assets/);
    // erase: true, as its Shift+drag: the placed props near the points out, one edit; none near, no edit.
    expect(await runAgentBrush({ scatter: () => null, place: () => tool, ai: () => null }, 'place.click', { points: [[5, 0, 0]], erase: true })).toEqual({ placed: 0, erased: 1 });
    expect(gone).toEqual([objects[0]]);
    expect(erases).toEqual([1]);
    expect(await runAgentBrush({ scatter: () => null, place: () => tool, ai: () => null }, 'place.click', { points: [[250, 0, 0]], erase: true })).toEqual({ placed: 0, erased: 0 });
    expect(erases).toEqual([1]);
  });

  it('the Place tool\'s settings and draw (2026-12-16): a prop as a drop makes it by default; Min never over Max', () => {
    expect(placeSettingsOf(null)).toEqual({ placeAs: 'prop', order: 'alternate', randomYaw: false, alignToSurface: false, scaleLock: true, scaleMin: 1, scaleMax: 1 });
    expect(placeSettingsOf('{"scaleLock":false,"scaleMin":3,"scaleMax":0.5,"placeAs":"clutter"}')).toMatchObject({ scaleMin: 0.5, scaleMax: 3, placeAs: 'clutter' });
    // Locked, Max is Min; settings kept before the lock: Random scale off was scale 1, on its range unlocked.
    expect(placeSettingsOf('{"scaleLock":true,"scaleMin":2,"scaleMax":4}')).toMatchObject({ scaleMin: 2, scaleMax: 2 });
    expect(placeSettingsOf('{"randomScale":false,"scaleMin":0.8,"scaleMax":1.2}')).toMatchObject({ scaleLock: true, scaleMin: 1, scaleMax: 1 });
    expect(placeSettingsOf('{"randomScale":true,"scaleMin":0.8,"scaleMax":1.2}')).toMatchObject({ scaleLock: false, scaleMin: 0.8, scaleMax: 1.2 });
    // Alternate (the default): the props in their order, the first again after the last; Random: the draw's.
    expect([0, 1, 2, 3].map((t) => placeDraw(PLACE_DEFAULTS, 3, () => 0.99, t).pick)).toEqual([0, 1, 2, 0]);
    expect(placeDraw({ ...PLACE_DEFAULTS, order: 'random' }, 3, () => 0.99, 0)).toEqual({ pick: 2, yaw: null, scale: 1 });
    const d = placeDraw({ ...PLACE_DEFAULTS, randomYaw: true, scaleLock: false, scaleMin: 0.5, scaleMax: 1.5 }, 1, () => 0.5);
    expect(d.pick).toBe(0);
    expect(d.yaw).toBeCloseTo(Math.PI);
    expect(d.scale).toBeCloseTo(1);
    expect(placeDraw({ ...PLACE_DEFAULTS, scaleMin: 2, scaleMax: 2 }, 1, () => 0.9).scale).toBe(2);
  });

  it('scatter.stroke with no props to paint is refused by name', async () => {
    const r = scatterRig([]);
    await expect(runAgentBrush({ scatter: () => r.brush, ai: () => null }, 'scatter.stroke', { points: [[0, 0, 0]] })).rejects.toThrow(/assets/);
  });

  it('ai.paint lays a soil kind on the brush\'s cells along the points, one edit; refuses a soil not of its kind', async () => {
    const r = aiRig();
    const out = await runAgentBrush({ scatter: () => null, ai: () => r.tool }, 'ai.paint', { points: [[5, 0, 5], [45, 0, 5]], kind: 'blocked', size: 3 }) as { cells: number; soil: number };
    // The stroke's cells x 0..4 (sampled every half cell), the brush's three across about each: x -1..5 by z -1..1, each once.
    expect(out.soil).toBe(0);
    expect(out.cells).toBe(r.soils.size);
    expect(r.soils.size).toBe(7 * 3);
    expect(r.commits).toHaveLength(1);
    expect(r.commits[0]![0]).toBe(out.cells);
    await expect(runAgentBrush({ scatter: () => null, ai: () => r.tool }, 'ai.paint', { points: [[5, 0, 5]], kind: 'water', soil: 7 })).rejects.toThrow(/soil 7/);
    await expect(runAgentBrush({ scatter: () => null, ai: () => r.tool }, 'ai.paint', { points: [[500, 0, 500]], kind: 'water' })).rejects.toThrow(/no AI cell/);
  });
});
