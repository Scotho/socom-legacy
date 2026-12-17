import { describe, expect, it } from 'vitest';
import { facingVector, type AiMaps } from '@s2u/scene';
import { withMovedData, movedTurnOf, MOVED_DATA_PARTS } from '../../src/forge/mapDataMove';
import { hiddenDataKeyOf, withoutHiddenData } from '../../src/forge/mapDataHide';
import { mapDataGroups } from '../../src/forge/mapData';

/**
 * The map's own data objects' whole transform and delete (the owner, 2026-11-28: "the whole transform, position, rotation,
 * scaling ... and be able to delete them"; a browser adaptation, FG.R2). Each kind keeps of a transform what its own
 * record carries: a spawn slot and a respawn its facing, a hostage its yaw, a view its pitch, yaw and roll, a tactical
 * zone its size; tactical points, zones of any kind and views can be taken out, the rest keeping their own keys.
 */
const slot = (side: 0 | 1, index: number) => ({ side, index, position: [index, 0, side] as [number, number, number], facing: facingVector(0) });
const ai = {
  maps: [{
    cellSize: [10, 10], cellsX: 100, cellsZ: 100,
    zones: [{ name: 'Extract', kind: 1, corner: { x: 10, z: 10 }, width: 4, height: 2 }, { name: 'Hud', kind: 5, corner: { x: 50, z: 50 }, width: 2, height: 2 }],
    points: [{ name: 'P0' }, { name: 'P1' }, { name: 'P2' }],
  }],
};
const map = {
  slots: [slot(0, 0), slot(1, 0)],
  respawns: [slot(0, 0)],
  escortees: [{ name: 'Hostage1', at: [1, 2, 3] as [number, number, number], yaw: 0 }],
  tac: {
    points: [{ name: 'P0', kind: 0, x: 0, z: 0 }, { name: 'P1', kind: 0, x: 10, z: 10 }, { name: 'P2', kind: 0, x: 20, z: 20 }],
    zones: [
      { name: 'Extract', kind: 1, minX: 100, maxX: 140, minZ: 100, maxZ: 120 },
      { name: 'Hud', kind: 5, minX: 500, maxX: 520, minZ: 500, maxZ: 520 },
    ],
  },
  scenicViews: [
    { name: 'V0', at: [0, 0, 0] as [number, number, number], pitch: 0, yaw: 0, roll: 0 },
    { name: 'V1', at: [1, 1, 1] as [number, number, number], pitch: 0, yaw: 0, roll: 0 },
    { name: 'V2', at: [2, 2, 2] as [number, number, number], pitch: 0, yaw: 0, roll: 0 },
  ],
  ai: ai as unknown as AiMaps | null,
};

describe('the map data a transform moves', () => {
  it('a spawn slot and a respawn: their place and their facing (the port\'s yaw: 0 down -z, left positive)', () => {
    const out = withMovedData(map, { 'slot:A1': { at: [5, 6, 7], turn: [90, 0, 0] }, 'respawn:A1': { at: [1, 1, 1], turn: [180, 0, 0] } });
    expect(out.slots[0]!.position).toEqual([5, 6, 7]);
    expect(out.slots[0]!.facing[0]).toBeCloseTo(-1);
    expect(out.slots[0]!.facing[1]).toBeCloseTo(0);
    expect(out.respawns[0]!.facing[1]).toBeCloseTo(1);
    expect(out.slots[1]).toBe(map.slots[1]);
    expect(movedTurnOf('slot', out.slots[0]!)).toBeCloseTo(90);
  });

  it('a hostage its yaw; a view its pitch, yaw and roll', () => {
    const out = withMovedData({ ...map, ai: null }, { 'hostage:Hostage1': { at: [1, 2, 3], turn: [45, 0, 0] }, 'view:1': { at: [9, 9, 9], turn: [30, -10, 5] } });
    expect(out.escortees[0]!.yaw).toBe(45);
    expect(out.scenicViews[1]).toMatchObject({ at: [9, 9, 9], yaw: 30, pitch: -10, roll: 5 });
  });

  it('a tactical zone its size about its centre, the AI map\'s zone of its name with it by whole cells', () => {
    const out = withMovedData(map, { 'taczone:Extract': { at: [120, 0, 110], scale: [2, 1, 0.5] } });
    expect(out.tac.zones[0]).toMatchObject({ minX: 80, maxX: 160, minZ: 105, maxZ: 115 });
    expect(out.ai!.maps[0]!.zones[0]).toMatchObject({ width: 8, height: 1 });
  });

  it('each kind names the parts of a transform its record carries', () => {
    expect(MOVED_DATA_PARTS['slot']).toEqual({ yaw: true, pitch: false, roll: false, scale: false });
    expect(MOVED_DATA_PARTS['view']).toEqual({ yaw: true, pitch: true, roll: true, scale: false });
    expect(MOVED_DATA_PARTS['taczone']).toEqual({ yaw: false, pitch: false, roll: false, scale: true });
    expect(MOVED_DATA_PARTS['bomb']).toEqual({ yaw: false, pitch: false, roll: false, scale: false });
  });
});

describe('the map data a delete takes out', () => {
  it('tactical points and views by their place in the disc\'s list, the rest keeping theirs (`src`)', () => {
    const out = withoutHiddenData(map, ['tacpoint:1', 'view:0']);
    expect(out.tac.points.map((p) => p.name)).toEqual(['P0', 'P2']);
    expect(out.ai!.maps[0]!.points.map((p) => p.name)).toEqual(['P0', 'P2']);
    expect(out.scenicViews.map((v) => v.name)).toEqual(['V1', 'V2']);
    // A kept one moved by its own key after a delete before it.
    const moved = withMovedData(out, { 'view:2': { at: [7, 7, 7] }, 'tacpoint:2': { at: [3, 0, 4] } });
    expect(moved.scenicViews[1]).toMatchObject({ name: 'V2', at: [7, 7, 7] });
    expect(moved.tac.points[1]).toMatchObject({ name: 'P2', x: 3, z: 4 });
    // The Outliner's rows keyed so too.
    const rows = mapDataGroups(out as never, () => 0).flatMap((g) => g.rows).map((r) => r.key);
    expect(rows).toEqual(expect.arrayContaining(['tacpoint:0', 'tacpoint:2', 'view:1', 'view:2']));
    expect(rows).not.toContain('view:0');
  });

  it('a tactical zone of any kind, the AI map\'s zone of its name and kind with it', () => {
    const out = withoutHiddenData(map, ['taczone:Hud']);
    expect(out.tac.zones.map((z) => z.name)).toEqual(['Extract']);
    expect(out.ai!.maps[0]!.zones.map((z) => z.name)).toEqual(['Extract']);
  });

  it('a row\'s delete key: a tactical point, a zone of any kind, a view', () => {
    expect(hiddenDataKeyOf({ key: 'tacpoint:4' })).toBe('tacpoint:4');
    expect(hiddenDataKeyOf({ key: 'view:2' })).toBe('view:2');
    expect(hiddenDataKeyOf({ key: 'taczone:1', data: { name: 'Hud', kind: 5 } })).toBe('taczone:Hud');
    expect(hiddenDataKeyOf({ key: 'taczone:0', data: { name: 'Extract', kind: 1 } })).toBe('zone:Extract');
  });
});
