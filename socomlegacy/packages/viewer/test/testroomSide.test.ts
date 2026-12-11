import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { packGround } from '../src/sim';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { NetClient, type NetWalk } from '../src/net/client';
import { LoopbackMatch, simMapOfLoaded, type LoadedForMatch } from '../src/net/loopback';
import {
  TESTROOM_SIDE_ADAPTATION, TESTROOM_SIDE_PARAM, testroomMapSide, testroomOfflineSide, testroomSide, testroomSoloSide,
} from '../src/testroomSide';

/**
 * TESTROOM-SIDE (the owner's request; a dev affordance, a browser adaptation with no original, product track): the test
 * room takes `?side=terrorist` (or `?side=seal`) so its player starts on that side, with its body, character type and kit.
 * Absent or anything else: a SEAL, as the test room has always started. Offline only: the page's own room (`LoopbackMatch`)
 * seats its one player on that side through the room's existing `soloSide` option; a server room seats by its own rule
 * and is never asked. Unit test.
 */
describe('TESTROOM-SIDE: the test room\'s side on the address', () => {
  it('is the `side` parameter, labelled an adaptation', () => {
    expect(TESTROOM_SIDE_PARAM).toBe('side');
    expect(TESTROOM_SIDE_ADAPTATION).toMatch(/adaptation/i);
  });
  it.each([
    ['', 'seal'], ['?side=terrorist', 'terrorist'], ['?side=seal', 'seal'], ['?side=junk', 'seal'], ['?side', 'seal'],
    ['?side=TERRORIST', 'seal'], ['?devmode&map=mp11&side=terrorist', 'terrorist'], ['?map=mp11', 'seal'],
  ] as const)('%s -> %s', (search, want) => {
    expect(testroomSide(search)).toBe(want);
  });

  it('offline (no room page) the side is the asked one; with a room page, the room\'s team, else a SEAL as before', () => {
    expect(testroomOfflineSide(null, 'terrorist', false)).toBe('terrorist');
    expect(testroomOfflineSide(null, 'seal', false)).toBe('seal');
    expect(testroomOfflineSide({ client: { team: 'seal' } }, 'terrorist', false)).toBe('seal');
    expect(testroomOfflineSide({ client: { team: null } }, 'terrorist', false)).toBe('seal');
    expect(testroomOfflineSide({ client: { team: 'terrorist' } }, 'seal', false)).toBe('terrorist');
  });

  it('online (Online set) with no room page yet, or between rooms, a SEAL: the asked side is never read online', () => {
    expect(testroomOfflineSide(null, 'terrorist', true)).toBe('seal');
    expect(testroomOfflineSide(null, 'terrorist', false)).toBe('terrorist');
    expect(testroomOfflineSide({ client: { team: 'terrorist' } }, 'seal', true)).toBe('terrorist');
  });

  it("main.ts reads the side online-aware, and the free walk's stand and spawn follow the load side", () => {
    const main = readFileSync(resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toContain('const matchSide = (): Side => testroomOfflineSide(net, TESTROOM_SIDE, !!NET.url);');
    expect(main).toContain('const stand = standOf(map, view, loadSide);');
    expect(main).toContain("freeWalkSpawn(stand.feet, map.slots, 'content' in map, loadSide)");
  });

  it('a map load stands the body and kit on the asked side offline, a SEAL while a server room is the target', () => {
    expect(testroomMapSide(false, 'terrorist')).toBe('terrorist');
    expect(testroomMapSide(false, 'seal')).toBe('seal');
    expect(testroomMapSide(true, 'terrorist')).toBe('seal');
  });

  it('the solo room\'s soloSide names the page\'s seat alone (any other seat the room\'s default)', () => {
    const soloSide = testroomSoloSide('terrorist');
    expect(soloSide(1)).toBe('terrorist');
    expect(soloSide(2)).toBeUndefined();
  });

  it('main.ts gives the solo room no soloSide for a SEAL (byte for byte as before), testroomSoloSide for a Terrorist', () => {
    const main = readFileSync(resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toContain("...(TESTROOM_SIDE === 'seal' ? {} : { soloSide: testroomSoloSide(TESTROOM_SIDE) }),");
    expect(main).toContain('const TESTROOM_SIDE: Side = testroomSide(SEARCH);');
  });
});

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };

function flat(): LoadedForMatch {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: 2, facing: [1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  return {
    path: 'RUN/MP99.ZDB', name: 'FLAT', ground: packGround(PARAMS, [floor], owners),
    slots: [slot(0, 0, -100, 0), slot(1, 0, 100, 0)], respawns: [slot(0, 0, -300, 0)], doors: [],
  };
}

class Walk implements NetWalk {
  feet: [number, number, number] = [0, 0, 0];
  setNetTap(): void {}
  respawn(at: readonly [number, number, number]): boolean { this.feet = [at[0], at[1], at[2]]; return true; }
  nudge(): void {}
  setLocked(): void {}
  knock(): boolean { return true; }
}

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('TESTROOM-SIDE: the page\'s own room seats the asked side', () => {
  it.each(['seal', 'terrorist'] as const)('?side=%s: the welcome seats the player there, and the page\'s side follows', async (side) => {
    const match = new LoopbackMatch(simMapOfLoaded(flat()), null, { rules: 'classic', auto: false, ...(side === 'seal' ? {} : { soloSide: testroomSoloSide(testroomSide(`?side=${side}`)) }) });
    const client = new NetClient({ url: 'loopback:', map: 'MP99', name: 'Solo', socket: match.socket }, new Walk());
    await flush();
    expect(client.team).toBe(side);
    expect(testroomOfflineSide({ client }, 'seal', false)).toBe(side);
    match.stop();
  });
});
