import { describe, expect, it } from 'vitest';
import type { EffectOp, EffectProgram, GridParams, WorldPoly } from '@s2u/scene';
import { fromToHold, leverHold } from '../src/gates';
import { ACTION_TYPE_CODES, type MapAction } from '../src/mapActions';
import type { MapInstance, MapMeta } from '../src/mapMeta';
import { groundGrid, packGround } from '../src/mover';
import { bareMeta, WorldState } from '../src/worldState';

/**
 * LATER 1382 (research 174 s5.1, 175 s5.3; reading, pending review): the world's run of a gate lever's program holds on the
 * leaf's slide for its seconds as it holds on the handle's turn. `FUN_0025f9b0` answers done at once only when the node is
 * not found (D:L108905-108908) and otherwise holds while dt plus the elapsed time is at or under +0x34 (D:L108910-108918),
 * the one answer for a rotation and a translation alike (D:L109030); `../src/gates` `fromToHold`. Synthetic programs in
 * the disc's shape (`gateLever.devdisc.test.ts` pins the disc's own: MP11 `gateopen` is `~FENCE_GATE` 0x82, the slide
 * flags 9 over 3 s, `~FENCE_GATE` 0x102): the loop's held slot stops 3 s after it starts; a rotation-only lever command
 * holds as before; a program that slides no gate leaf is as before (its from-to ends at once); the round's reset cuts
 * the run and its loop stops at once (R617 (2), WORLD_RESET_DROPS_SLOTS_ADAPTATION).
 */

const TICK = 1 / 60;
const PANEL = 'worldmodel/epanel_di1', LEVER = 'worldmodel/lever_1', HAND = 'worldmodel/lever_1/gatehand';
const LEAF = 'worldmodel/access1/gate_move1', HOOK = 'worldmodel/access1/hook_move1';

const loop = (name: string, node: number, flags: number): EffectOp => ({ op: 'sound', sound: name, node, volume: 1, flags, newPlay: (flags & 0x80) !== 0 });
const click = (name: string, node: number): EffectOp => ({ op: 'sound', sound: name, node, volume: 1, flags: 130, newPlay: true });
const slide = (node: number): EffectOp => ({
  op: 'fromTo', node, flags: 9, seconds: 3, from: [0, 0, 0], to: [0, 0, 0], translation: { from: null, to: [-20, 0, 0], rate: [-20 / 3, 0, 0] },
});
const turn = (node: number): EffectOp => ({
  op: 'fromTo', node, flags: 0x60, seconds: 0.5, from: [0, 0, 0], to: [0, 0, 0],
  rotation: { from: [0, 0, 0, 1], to: [-0.7660444378852844, 0, 0, 0.6427876353263855] },
});

/** A gate lever's slide: start the loop (0x82), slide the leaf 3 s, stop the loop (0x102) -- MP11 `gateopen`'s shape. */
const slideProgram: EffectProgram = {
  name: 'gate_slide', root: 1, flags: 34, nodes: ['NA', 'lever_1', 'gatehand', 'gate_move1'],
  sequences: [{ name: 'NA', activation: 1, ops: [loop('~FENCE_GATE', 3, 0x82), slide(3), loop('~FENCE_GATE', 3, 0x102)] }],
};
/** A gate lever whose run turns the handle 0.5 s between two clicks; its slide is in a sequence it never calls. */
const turnProgram: EffectProgram = {
  name: 'gate_turn', root: 1, flags: 34, nodes: ['NA', 'lever_1', 'gatehand', 'gate_move1'],
  sequences: [
    { name: 'NA', activation: 1, ops: [click('.SWITCH_SMALL', 2), turn(2), click('.MARK', 2)] },
    { name: 'gateopen', activation: 2, ops: [slide(3)] },
  ],
};
/** No gate leaf: the same loop and slide on `hook_move1`, a program the world runs as before (its from-to ends at once). */
const hookProgram: EffectProgram = {
  name: 'hook_slide', root: 1, flags: 34, nodes: ['NA', 'lever_1', 'gatehand', 'hook_move1'],
  sequences: [{ name: 'NA', activation: 1, ops: [loop('~HOOK', 3, 0x82), slide(3), loop('~HOOK', 3, 0x102)] }],
};

function rig() {
  const params: GridParams = { atomCount: 256, posts: 4, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -100, originZ: -100 };
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: LEAF, region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([0, 0, 40, 0, 30, 40, 8, 30, 40, 8, 0, 40]),
  };
  const ground = packGround(params, [poly], [{ modelName: 'worldmodel', path: LEAF, first: 0, count: 1, sweep: { minX: -40, maxX: 40, minZ: -40, maxZ: 80 } }]);
  const action = (valve: string, anim: string): MapAction => ({
    node: 'epanel_di1', type: 'SWITCH', typeCode: ACTION_TYPE_CODES.SWITCH!, valve, anims: [anim],
    team: null, range: 15, elevation: -1, points: 0, bitmap: '', path: PANEL, at: [0, 0, 0],
  });
  const paths = [PANEL, LEVER, HAND, 'worldmodel/access1', LEAF, HOOK];
  const instances: MapInstance[] = paths.map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  const meta: MapMeta = {
    ...bareMeta('MP11'), actions: [action('gate1', 'gate_slide'), action('gate2', 'gate_turn'), action('hook1', 'hook_slide')],
    instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])),
    scene: { destructibles: [], programs: [slideProgram, turnProgram, hookProgram].map((program) => ({ program, search: [0, 0, 0, 0] })) },
  };
  let k = 0;
  const slots: { k: number; key: string; verb: string; name: string }[] = [];
  const oneShots: { k: number; name: string; path: string | null }[] = [];
  const world = new WorldState(meta, ground, groundGrid(ground), {
    sound: (name, path) => oneShots.push({ k, name, path }),
    soundSlot: (key, verb, name) => slots.push({ k, key, verb, name }),
  });
  world.applyInitial();
  const step = (ticks: number) => { for (let i = 0; i < ticks; i++) { k++; world.step(TICK); } };
  return { world, slots, oneShots, step };
}

describe('LATER 1382: the world holds a gate lever program on the leaf slide as on the handle turn', () => {
  it('start-loop, a 3 s translation, stop-loop: the held slot stops 3 s after it starts, never in the same tick', () => {
    const r = rig();
    expect(r.world.executeAction('gate1', false, true)).toBe(true);        // a page presentation run of the room pull
    r.step(240);
    const fence = r.slots.filter((s) => s.name === '~FENCE_GATE' && s.verb !== 'place');
    expect(fence.map((s) => s.verb)).toEqual(['start', 'stop']);
    const [start, stop] = fence as [typeof fence[number], typeof fence[number]];
    expect(stop.key).toBe(start.key);
    expect(start.k).toBe(0);                                                 // the run begins at the event
    expect(stop.k).toBeGreaterThan(start.k);
    expect(Math.abs((stop.k - start.k) * TICK - 3)).toBeLessThanOrEqual(TICK + 1e-9);
    expect(r.oneShots.map((s) => s.name)).toEqual([]);                       // the loop is a held slot, never a one-shot
    expect(r.world.actionRefusal(0)).toBeNull();                             // the run is over once the slide is
  });

  it('the run is busy through the slide: refused at 2.5 s, free after 3 s (the room busy window, as GateSet holds its slide)', () => {
    const r = rig();
    expect(r.world.executeAction('gate1', false, true)).toBe(true);
    r.step(150);
    expect(r.world.actionRefusal(0)).toBe('busy');
    expect(r.world.executeAction('gate1', false, true)).toBe(false);
    r.step(32);
    expect(r.world.actionRefusal(0)).toBeNull();
  });

  it('a rotation-only lever command holds as before: the click after the 0.5 s turn comes 0.5 s after the first', () => {
    const r = rig();
    expect(r.world.executeAction('gate2', false, true)).toBe(true);
    r.step(60);
    expect(r.oneShots.map((s) => [s.name, s.path])).toEqual([['.SWITCH_SMALL', HAND], ['.MARK', HAND]]);
    const [a, b] = r.oneShots as [typeof r.oneShots[number], typeof r.oneShots[number]];
    expect(a.k).toBe(0);
    expect(Math.abs((b.k - a.k) * TICK - 0.5)).toBeLessThanOrEqual(TICK + 1e-9);
  });

  it('a program that slides no gate leaf is as before: its from-to ends at once, its loop stopped in the tick it starts', () => {
    const r = rig();
    expect(r.world.executeAction('hook1', false, true)).toBe(true);
    const hook = r.slots.filter((s) => s.name === '~HOOK' && s.verb !== 'place');
    expect(hook.map((s) => [s.verb, s.k])).toEqual([['start', 0], ['stop', 0]]);
    expect(r.world.actionRefusal(2)).toBeNull();
  });

  it('the round reset mid-slide cuts the run: the loop is stopped at the reset, not at the slide end', () => {
    const r = rig();
    expect(r.world.executeAction('gate1', false, true)).toBe(true);
    r.step(60);
    expect(r.slots.filter((s) => s.name === '~FENCE_GATE').map((s) => s.verb)).toEqual(['start']);
    r.world.reset();
    const fence = r.slots.filter((s) => s.name === '~FENCE_GATE' && s.verb !== 'place');
    expect(fence.map((s) => [s.verb, s.k])).toEqual([['start', 0], ['stop', 60]]);
    expect(fence[1]!.key).toBe(fence[0]!.key);
    r.step(240);
    expect(r.slots.filter((s) => s.name === '~FENCE_GATE' && s.verb !== 'place')).toHaveLength(2);   // no second stop
  });
});

describe('LATER 1382: fromToHold and leverHold', () => {
  const run = (tick: (dt: number) => boolean | number): number => {
    tick(0);                                                                   // the begin tick, at dt 0
    for (let k = 1; k <= 600; k++) if (tick(TICK) !== false) return k;
    return -1;
  };

  it('fromToHold holds a translation, a rotation and both for their seconds, the rest of the tick handed on', () => {
    const t = fromToHold(slide(3), () => true)!;
    expect(typeof t).toBe('function');
    const done = run(t);
    expect(Math.abs(done * TICK - 3)).toBeLessThanOrEqual(TICK + 1e-9);
    const r = fromToHold(turn(2), () => true)!;
    expect(Math.abs(run(r) * TICK - 0.5)).toBeLessThanOrEqual(TICK + 1e-9);
    const both: EffectOp = { ...slide(3), rotation: { from: [0, 0, 0, 1], to: [0, 0, 0, 1] } } as EffectOp;
    expect(Math.abs(run(fromToHold(both, () => true)!) * TICK - 3)).toBeLessThanOrEqual(TICK + 1e-9);
    const last = fromToHold(slide(3), () => true)!;
    last(0);
    expect(last(3.25)).toBeCloseTo(0.25, 9);                                  // past the end: the rest of the tick
  });

  it('fromToHold answers at once for a node not found, a zero-second command and any other command', () => {
    expect(fromToHold(slide(3), () => false)).toBeUndefined();
    expect(fromToHold({ ...slide(3), seconds: 0 } as EffectOp, () => true)).toBeUndefined();
    expect(fromToHold(click('.SWITCH_SMALL', 2), () => true)).toBeUndefined();
  });

  it('leverHold keeps to the lever turn: a rotation held, a translation-only slide left to the host as before', () => {
    expect(leverHold(slide(3), () => true)).toBeUndefined();
    const r = leverHold(turn(2), () => true)!;
    expect(Math.abs(run(r) * TICK - 0.5)).toBeLessThanOrEqual(TICK + 1e-9);
    expect(leverHold(turn(2), () => false)).toBeUndefined();
  });
});
