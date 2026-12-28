// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { materialTable, surfaceMaterial, type CollisionOwner, type EffectProgram, type GridParams, type WorldPoly } from '@s2u/scene';
import { CAM_FAR } from '../../viewer/src/cameraRig';
import { actionRayDetail } from '../../viewer/src/equipment';
import {
  bareMeta, encodeCommands, groundGrid, headEye, headPoint, packGround, PROTOCOL_VERSION, TICK_HZ,
  type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

// MRP-12 review regression: synthetic geometry exercises the existing ordered-owner action query.
// Distances and the no-op radio program are test instruments, not authored gameplay data.
const RADIO = 'worldmodel/radio', WALL = 'worldmodel/wall';
const TABLE = materialTable();
const INVISIBLE = TABLE.findIndex(m => m.name === 'INVISIBLE_DI');
const OPAQUE = TABLE.findIndex(m => m.name === 'METAL_THICK');
const materialOf = (byte: number) => surfaceMaterial(byte, '');
type V3 = [number, number, number];

function radioMap(farFirst: boolean): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 12, cellsZ: 12, originX: -1200, originZ: -1200 };
  const floor: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3,
    material: OPAQUE, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1200, 0, 1200, 1200, 0, 1200, 1200, 0, -1200, -1200, 0, -1200]) };
  const face = (path: string, z: number, material: number): WorldPoly => ({ ...floor, path, material, ditype: 2,
    points: Float32Array.from([-30, 0, z, 30, 0, z, 30, 40, z, -30, 40, z]) });
  const walls = (farFirst ? [-100, -10] : [-10, -100]).map(z => face(WALL, z, OPAQUE));
  const polys = [floor, ...walls, face(RADIO, -20, INVISIBLE)];
  const owners: CollisionOwner[] = [
    { modelName: 'worldmodel', path: floor.path, first: 0, count: 1 },
    { modelName: 'worldmodel', path: WALL, first: 1, count: 2 },
    { modelName: 'worldmodel', path: RADIO, first: 3, count: 1 },
  ];
  const ground = packGround(params, polys, owners);
  const program: EffectProgram = { name: 'radio_test', root: 0, flags: 0, nodes: ['radio'],
    sequences: [{ name: 'main', activation: 1, ops: [{ op: 'wait', seconds: 0.25, range: 0, frames: null }] }] };
  const instances = owners.map((o, id) => ({ id, path: o.path, node: o.path.split('/').at(-1)!, modelName: 'worldmodel', root: o.path }));
  const slot = (side: 0 | 1) => ({ side, index: 0, position: [side === 0 ? -500 : 500, 0, 100] as V3,
    onFloor: true, step: side === 0 ? 2 : 6, facing: [0, -1] as [number, number], loc: { map: 0, x: 0, z: 0 } });
  return { stem: 'MP99', name: 'RADIO RAY TEST', ground, grid: groundGrid(ground), spawns: null,
    slots: [slot(0), slot(1)], respawns: [], notes: [], meta: { ...bareMeta('MP99'), instances,
      instanceByPath: new Map(instances.map(i => [i.path, i.id])), actions: [{ node: 'radio', path: RADIO, at: [0, 16, -20],
        type: 'SWITCH', typeCode: 2, valve: 'radio', anims: ['radio_test'], tcm: true, team: null,
        range: 32, elevation: -1, points: 0, bitmap: '' }],
      scene: { programs: [{ program, search: [0] }], destructibles: [] } } };
}

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
}

describe('TCM radio query extent (current page/authority compatibility; research174 section12)', () => {
  it.each([true, false])('keeps owner surface order with far-first=%s and the full page ray', farFirst => {
    const map = radioMap(farFirst);
    let now = 0;
    const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 60 });
    const clients = [new Client(), new Client()];
    clients.forEach((c, i) => room.hello(i + 1, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP99' }, `192.0.2.${i + 1}`));
    const step = (): void => {
      for (const id of [1, 2]) {
        const p = room.player(id)!;
        const c: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: p.sim.walker.state.yaw,
          pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      }
      now += 1000 / TICK_HZ; room.step();
    };
    step();
    const p = room.player(1)!;
    p.sim.walker.place(0, 0, 0); p.sim.walker.state.yaw = 0;
    for (let i = 0; i < TICK_HZ; i++) step();
    expect(p.sim.walker.airborne).toBe(false);
    const frame = p.cone.frame(p.sim.seq)!;
    const eye = headEye(map.grid, frame.feet, headPoint(frame), () => true);
    const surface = { path: RADIO, point: [eye[0], eye[1], -20] as V3 };
    const full = actionRayDetail(map.grid, eye, [eye[0], eye[1], eye[2] - CAM_FAR], room.world.meta.actions, materialOf);
    expect(full.pick?.path).toBe(farFirst ? RADIO : WALL);
    expect(full.opaque?.point[2]).toBe(farFirst ? -100 : -10);
    const short = actionRayDetail(map.grid, eye, [eye[0], eye[1], eye[2] + (surface.point[2] - eye[2]) * 2], room.world.meta.actions, materialOf);
    expect(short.pick?.path, 'truncation wrongly admits the later near face of the same opaque owner').toBe(WALL);
    clients.forEach(c => { c.events.length = 0; }); room.takeDrops();
    room.text(1, { type: 'action', seq: p.sim.seq, action: 0, surface });
    step();
    expect(room.takeDrops() ?? {}).toEqual(farFirst ? {} : { 'action: walled': 1 });
    const actions = clients.map(c => c.events.filter(e => e.type === 'action'));
    expect(actions[0]).toEqual(farFirst ? [{ type: 'action', action: 0, by: 1 }] : []);
    expect(actions[1]).toEqual(actions[0]);
  });
});
