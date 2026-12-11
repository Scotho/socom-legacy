import { describe, expect, it } from 'vitest';
import type { AiMaps, AiSubMap, EffectProgram } from '@s2u/scene';
import * as doors from '../src/doors';
import type { DoorSpec } from '../src/doors';

/**
 * H345 / LATER 362c (v0.4.34; reading, pending review, beside the capture DOOR-KICK-SIDE-r0004): the kick's side. r0004's
 * `FUN_005f3cb0` (D4:L542792-542819; r0001 `FUN_005ec4e0` D:L500521-500567) answers 1, the kick, ONLY for a door action
 * with two animations, a press of at least 0.5, a player presser, and the first marker bound to the action of type 1
 * (word bits 23-27), state 0 (bits 20-22: the door shut) and +8 bit 0x10 clear, when the octant from the presser's AI
 * cell to the marker's cell (`FUN_00518da0`; r0001 `FUN_00518ae0` D:L386202-386214 -> `FUN_00518b60` D:L386241-386308)
 * scores above 0 against the marker's direction (word bits 0-3) by `FUN_00519340` (r0001 `FUN_00519080`
 * D:L386449-386470): equal 1, one step 0.7071, two 0, three -0.7071, else -1 -- no 7 -> 0 wrap.
 *
 * The numbers are the capture's (RECORD.md's per-round table, R7 and R8; Sandstorm MP73, measured on one console): each
 * door's bound marker cell and its word +0x04 (shut; bit 20 set while open, R7), the presser's AI cell (+0xe8) on the
 * row before the press, the pressure word on the release row (the rig's; the pick reads +0x120 one falling step after
 * it, research 92 section 6), and the animation index played. Synthetic doors on a 10-unit grid from the origin, the
 * presser given by its accepted AI cell (+0xe8, `kickPresserCell`): the rule alone (the cells off the disc are
 * `doorKickSide.devdisc.test.ts`'s).
 */

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const program = (name: string): EffectProgram => ({ name, root: 0, flags: 0, nodes: ['NA'], sequences: [] });
const GRID = { index: 0, min: [0, 0, 0] as [number, number, number], cellsX: 400, cellsZ: 400, cellSize: [10, 10] as [number, number] };

type Marker = { loc: { map: number; x: number; z: number }; word: number; flags: number; grid: typeof GRID; action: number };
const door = (x: number, z: number, word: number, flags = 0x08, two = true): DoorSpec => ({
  index: 0, node: 'door', path: 'door', valve: 'v', range: 10, elevation: -1, local: I, parent: I, owners: [],
  sweep: { minX: -1, maxX: 1, minZ: -1, maxZ: 1 },
  programs: two ? [program('singleDoor_left'), program('kick_door')] : [program('singleDoor_left')],
  marker: { loc: { map: 0, x, z }, word, flags, grid: GRID, action: 0 } satisfies Marker,
} as DoorSpec);
/** The presser's accepted AI cell (x, z) on `GRID` (+0xe8). */
const at = (x: number, z: number): Cell => ({ map: 0, x, z });

type Cell = { map: number; x: number; z: number };
type SideApi = {
  doorPick(spec: DoorSpec, press: number, cell: { x: number; z: number } | null, valve: number): 0 | 1;
  kickPresserCell(ai: AiMaps | undefined, feet: readonly number[] | null, prev: Cell | null): Cell | null;
  kickOctant(from: { x: number; z: number }, to: { x: number; z: number }): number;
  kickScore(octant: number, direction: number): number;
  KICK_SIDE_PLACEHOLDER?: unknown;
};
const api = doors as unknown as SideApi;

// The capture's doors (R8's table): marker cell, word +0x04 shut, bytes +0x08..
const FT7 = door(112, 129, 0x00800072);              // door 1: dir 2 (+x), bytes 08 00 01 00
const FT1 = door(118, 116, 0x00800012);              // door 2: dir 2
const FT6 = door(100, 115, 0x00800066);              // dir 6 (-x)
const FT3 = door(86, 132, 0x40800030, 0x48);         // dir 0 (-z), bytes 48 54 49 4f (0x10 clear)
const HARD = 0.9908, LIGHT = 0.3442;                 // the release row's pressure word (not the pick's), full key 45 rows / 4 rows

describe('H345: the kick only from the bound marker\'s side, shut, on a hard press (DOOR-KICK-SIDE-r0004)', () => {
  it('RED: KICK_SIDE_PLACEHOLDER is retired', () => {
    expect(api.KICK_SIDE_PLACEHOLDER).toBeUndefined();
  });

  it('RED: door_ft7 -- side A (cell 110:129) kicks 3/3, side B (114:129) opens 3/3, shut, hard press', () => {
    expect(api.doorPick(FT7, HARD, at(110, 129), 0)).toBe(1);      // A-hard-1..3
    expect(api.doorPick(FT7, HARD, at(114, 129), 0)).toBe(0);      // B-hard-1b..3
  });

  it('RED: door_ft7 -- the oblique points: A kicks 4/4, B opens', () => {
    for (const [x, z] of [[110, 130], [111, 130], [110, 128], [111, 127]] as const) expect(api.doorPick(FT7, HARD, at(x, z), 0)).toBe(1);   // A-obl-S30/S60/N30/N60
    for (const [x, z] of [[113, 130], [113, 127]] as const) expect(api.doorPick(FT7, HARD, at(x, z), 0)).toBe(0);                          // B-obl-S45/N45
  });

  it('RED: door_ft7 open (the valve 1, the marker\'s state 1): no kick from A (C2/C3, cell 111:129) nor B (B-open-hard)', () => {
    expect(api.doorPick(FT7, HARD, at(111, 129), 1)).toBe(0);
    expect(api.doorPick(FT7, HARD, at(114, 129), 1)).toBe(0);
  });

  it("RED (review F2): the marker's state is REPLACED by the valve & 7 (FUN_002b71d0 D4:L166230-166246), never ORed into the disc's", () => {
    // A stale state bit on the marker word (the capture's open word 0x00900072) with the valve back at 0: the state is 0.
    expect(api.doorPick(door(112, 129, 0x00900072), HARD, at(110, 129), 0)).toBe(1);
    // The valve's low three bits only: 8 -> 0 (kicks), 9 -> 1 and 2 -> 2 (no kick).
    expect(api.doorPick(FT7, HARD, at(110, 129), 8)).toBe(1);
    expect(api.doorPick(FT7, HARD, at(110, 129), 9)).toBe(0);
    expect(api.doorPick(FT7, HARD, at(110, 129), 2)).toBe(0);
  });

  it('RED: a light press from side A opens (D-light, D-macro30: 0.3442, 0.2964)', () => {
    expect(api.doorPick(FT7, LIGHT, at(110, 129), 0)).toBe(0);
    expect(api.doorPick(FT7, 0.2964, at(110, 129), 0)).toBe(0);
  });

  it('RED: door_ft1 kicks from A (116:117, 2/2); door_ft6 from E (101:115) only, not W (98:115); door_ft3 from neither', () => {
    expect(api.doorPick(FT1, HARD, at(116, 117), 0)).toBe(1);
    expect(api.doorPick(FT1, LIGHT, at(116, 117), 0)).toBe(0);
    expect(api.doorPick(FT6, HARD, at(101, 115), 0)).toBe(1);
    expect(api.doorPick(FT6, HARD, at(98, 115), 0)).toBe(0);
    expect(api.doorPick(FT3, HARD, at(85, 132), 0)).toBe(0);       // S: octant 2 against direction 0 scores 0, not above it
    expect(api.doorPick(FT3, HARD, at(86, 129), 0)).toBe(0);       // N: octant 4
  });

  it('RED: no bound marker, a marker of another type, mask 0x10 set, one animation, or no feet: never a kick', () => {
    const bare = { ...FT7 } as DoorSpec & { marker?: unknown };
    delete bare.marker;
    expect(api.doorPick(bare, 1, at(110, 129), 0)).toBe(0);
    expect(api.doorPick(door(112, 129, 0x01000072), 1, at(110, 129), 0)).toBe(0);   // type 2
    expect(api.doorPick(door(112, 129, 0x00800072, 0x18), 1, at(110, 129), 0)).toBe(0);
    expect(api.doorPick(door(112, 129, 0x00800072, 0x08, false), 1, at(110, 129), 0)).toBe(0);
    expect(api.doorPick(FT7, 1, null, 0)).toBe(0);
  });

  it('RED: the octant (FUN_00518b60: 0 -z, 2 +x, 4 +z, 6 -x; strict improvement, the first tie) and the score (no wrap)', () => {
    expect(api.kickOctant({ x: 110, z: 129 }, { x: 112, z: 129 })).toBe(2);
    expect(api.kickOctant({ x: 114, z: 129 }, { x: 112, z: 129 })).toBe(6);
    expect(api.kickOctant({ x: 86, z: 129 }, { x: 86, z: 132 })).toBe(4);
    expect(api.kickOctant({ x: 116, z: 117 }, { x: 118, z: 116 })).toBe(1);
    expect(api.kickOctant({ x: 5, z: 5 }, { x: 5, z: 5 })).toBe(6);  // a zero delta stays zero (FUN_00309110): the first, 6
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((o) => api.kickScore(o, 0))).toEqual([1, 0.7071067690849304, 0, -0.7071067690849304, -1, -1, -1, -1]);
    expect(api.kickScore(7, 0)).toBe(-1);                            // no 7 -> 0 wrap
    expect(api.kickScore(0, 7)).toBe(-1);                            // nor 0 -> 7: the no-wrap case both ways
    expect(api.kickScore(1, 2)).toBeCloseTo(0.7071, 4);
  });
});

/**
 * Review F3: the presser's cell is its body's +0xe8, the last located cell `CAiMap::IsTraversable` (r0004 `FUN_0052c910`,
 * r0001 `FUN_0052a090` D:L394982-395013) accepts, written by `CZSealBody::UpdateAiMapLoc` (r0004 `FUN_005be100`
 * D4:L512716-512763; r0001 `FUN_005b7ba0` D:L471278-471318) -- not the cell the feet fall in now. A synthetic sub-map 0 on
 * `GRID`'s 10-unit cells, x 100-119 by z 120-134, every cell walkable (soil 1) but (112, 128), soil 0.
 */
function synthAi(): AiMaps {
  const x0 = 100, x1 = 120, z0 = 120, z1 = 135, w = x1 - x0;
  const rows: AiSubMap['rows'] = [];
  for (let z = 0; z < z1; z++) rows.push(z < z0 ? { x0: 0, x1: 0, first: 0 } : { x0, x1, first: (z - z0) * w });
  const cells = new Uint32Array(w * (z1 - z0)).fill((0x80000001) >>> 0);
  cells[(128 - z0) * w + (112 - x0)] = 0x80000000;
  const sub = {
    index: 0, name: 'synth', id: 0, flags: 0, min: [0, 0, 0], max: [4000, 0, 4000], cellsX: 400, cellsZ: 400, cellSize: [10, 10],
    param: 0.5, stamp: 0, rows, cells, cellsB: new Uint32Array(cells.length), points: [], markers: [], links: [], zones: [], spawns: [], lines: [],
  } as AiSubMap;
  return { version: 2, maps: [sub], links: { words: 0, records: 0 }, spawns: [] };
}

describe("H345 review F3: the presser's cell is its last accepted AI cell (+0xe8), not its geometric one", () => {
  const ai = synthAi();

  it('RED: the cell is taken on a walkable cell, held on a blocked one, and held off the grid', () => {
    const a = api.kickPresserCell(ai, [1115, 0, 1285], null);
    expect(a).toEqual({ map: 0, x: 111, z: 128 });
    // Feet exactly on the edge x 1120 fall in blocked (112, 128): +0xe8 stays on (111, 128).
    expect(api.kickPresserCell(ai, [1120, 0, 1285], a)).toEqual({ map: 0, x: 111, z: 128 });
    expect(api.kickPresserCell(ai, [-50, 0, -50], a)).toEqual({ map: 0, x: 111, z: 128 });   // the locate fails: held
    expect(api.kickPresserCell(ai, [1105, 0, 1295], a)).toEqual({ map: 0, x: 110, z: 129 });
    expect(api.kickPresserCell(ai, null, a)).toEqual(a);
    expect(api.kickPresserCell(undefined, [1115, 0, 1285], null)).toBeNull();
  });

  it('RED: at the edge the accepted cell (111, 128) kicks door_ft7 where the geometric (112, 128) would open it', () => {
    const accepted = api.kickPresserCell(ai, [1120, 0, 1285], api.kickPresserCell(ai, [1115, 0, 1285], null));
    expect(api.doorPick(FT7, HARD, accepted, 0)).toBe(1);          // octant 3 against direction 2: 0.7071 > 0
    expect(api.doorPick(FT7, HARD, at(112, 128), 0)).toBe(0);      // octant 4: 0, not above it
  });
});
