import { describe, expect, it } from 'vitest';
import type { CollisionOwner, EffectProgram, GridParams, WorldPoly } from '@s2u/scene';
import { groundGrid, packGround } from '../src/mover';
import type { MapMeta } from '../src/mapMeta';
import { WorldState } from '../src/worldState';

/**
 * Codex C85 (e) (lane SUJO-FINISH's second builder; SIMULATION track, GUARDED): a page's presentation run draws its
 * own `RANDOM_WEIGHT` only where the outcome is presentation alone. A disc program's presentation run turns no node and
 * sets no valve (PF.R26): its random branches pick a sound, particles or a WAIT (the final read's census), so each page
 * draws its own, as each console does (`FUN_0025dcf0` D:L107790-107791). A Forge script's presentation run writes its
 * own valves on the page (FORGE_SCRIPT_VALVE_ADAPTATION): a 25% switch that sets a flag would miss on the room's fixed
 * 0.5 and could hit on a page, and the two then branch apart on the next press. Such a run takes the room's draw.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const FLOOR: WorldPoly = { path: 'worldmodel/floor', modelName: 'worldmodel', region: 0, material: 25, ptcount: 4, cameratype: 0, ditype: 3,
  points: Float32Array.from([-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100]) };
const OWNERS: CollisionOwner[] = [{ path: 'worldmodel/floor', modelName: 'worldmodel', first: 0, count: 1, flags: 0x1001 }];

/** A program: IF RANDOM_WEIGHT 0.25 -> `valve = 1` and a sound; ENDIF. */
const program = (name: string, valve = 'forge_flag_a'): EffectProgram => ({
  name, root: 0, flags: 0, nodes: [],
  sequences: [{ name: 'NA', activation: 1, ops: [
    { op: 'if', conditions: [{ kind: 'random', p: 0.25 }] },
    { op: 'valve', valve, operation: 11, operand: 1 },
    { op: 'sound', sound: '.HIT', node: 0, volume: 1 },
    { op: 'endif' },
  ] }],
}) as unknown as EffectProgram;

function world(name: string, valve = 'forge_flag_a') {
  const ground = packGround(PARAMS, [FLOOR], OWNERS), grid = groundGrid(ground);
  const meta = {
    stem: 'SYN', actions: [], diagnostics: [], instances: [], instanceByPath: new Map(), initial: [],
    scene: { destructibles: [], programs: [{ program: program(name, valve), search: [] }] },
  } as unknown as MapMeta;
  const sounds: string[] = [];
  const w = new WorldState(meta, ground, grid, { sound: (n) => { sounds.push(n); } });
  w.applyInitial();
  w.presentationRandom = () => 0.1;                           // a page's own draw: under 0.25
  return { w, sounds, run: (presentation: boolean) => w.runProgram(program(name, valve), { root: null, nodes: [], caller: null, valve: null, silent: false, presentation }) };
}

describe('a page\'s independent RANDOM_WEIGHT draws are presentation only (Codex C85 (e))', () => {
  it('a Forge switch\'s run that can set a flag takes the room\'s draw on the page: the page and the room agree', () => {
    const page = world('forge_switch_1_run'), room = world('forge_switch_1_run');
    page.run(true);
    room.run(false);
    expect(room.w.valve('forge_flag_a')).toBe(0);                // the room's 0.5 misses 0.25
    expect(page.w.valve('forge_flag_a')).toBe(room.w.valve('forge_flag_a'));
  });

  it('a disc program\'s presentation run still draws its own (it can only pick a sound): 0.1 takes the branch', () => {
    const page = world('radio_inbound', 'set_access1');
    page.run(true);
    expect(page.sounds).toEqual(['.HIT']);
    expect(page.w.valve('set_access1')).toBe(0);                  // a disc program's presentation writes no valve (PF.R26)
  });
});
