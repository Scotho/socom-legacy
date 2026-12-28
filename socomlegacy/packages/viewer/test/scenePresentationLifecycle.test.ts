// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { EffectOp, EffectProgram } from '@s2u/scene';
import { bareMeta, WorldState, type WorldHooks } from '../src/worldState';
import { groundGrid, packGround } from '../src/mover';

const PARENT = 'worldmodel/aircraft', CHILD = `${PARENT}/disabled_part`, OTHER = 'worldmodel/unrelated';
const wait = (seconds: number): EffectOp => ({ op: 'wait', seconds, range: 0, frames: null });
const program = (name: string, ops: EffectOp[]): EffectProgram => ({ name, root: 1, flags: 0xa2, nodes: ['NA', 'aircraft'], sequences: [{ name: 'main', activation: 1, ops }] });
function setup(delay = 0) {
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
  const flight = program('flight', [
    { op: 'siScript', subs: [] }, { op: 'active', node: 1, on: true },
    { op: 'sound', sound: '~ROTOR', node: 1, volume: 1, flags: 0x282 }, wait(3),
    { op: 'sound', sound: '~ROTOR', node: 1, volume: 1, flags: 0x102 }, { op: 'active', node: 1, on: false },
  ]);
  const head = (): EffectOp[] => [...(delay ? [wait(delay)] : []), { op: 'call', anim: 'flight' }];
  // Lane MAPS: on agent/next a translate moves its node only against the camera (`holdsAtCamera`); #1082's untethered
  // translate came with its owned roots (02d3eb531f, not taken: LATER 3174), so the unrelated motion is camera-anchored.
  const motion = program('other_motion', [{ op: 'translate', node: 1, ref: 2, xyz: [10, 20, 30], flags: 1 }]);
  motion.nodes = ['NA', 'unrelated', 'camera'];
  const programs = [program('radio1', head()), program('radio2', head()), flight, motion];
  const instances = [PARENT, CHILD, OTHER].map((path, id) => ({ id, path, node: path.split('/').at(-1)!, modelName: 'worldmodel', root: path }));
  const meta = { ...bareMeta('SYN'), instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])),
    initial: [{ path: CHILD, deactivate: true, saveActive: true, saveTransform: false, saveParent: false }],
    actions: ['radio1', 'radio2'].map((name) => ({ node: name, type: 'SWITCH' as const, typeCode: 2, valve: name, anims: [name], team: null,
      range: 30, elevation: -1, points: 0, bitmap: 'action_helo.tif', path: PARENT, at: [0, 0, 0] as [number, number, number] })),
    scene: { destructibles: [], programs: programs.map((p) => ({ program: p, search: [0, 0] })) } };
  const sounds: { key: string; verb: string }[] = [], drawn = new Map<string, boolean>(), moved: string[] = [];
  const hooks: WorldHooks = {
    translate: (path) => moved.push(path),
    soundSlot: (key, verb) => sounds.push({ key, verb }),
    // WorldView.setNodeActive changes every descendant; model that public drawing contract here.
    visible: (path, on) => { for (const i of instances) if (i.path === path || i.path.startsWith(`${path}/`)) drawn.set(i.path, on); },
  };
  const world = new WorldState(meta, ground, groundGrid(ground), hooks);
  world.applyInitial();
  const step = (seconds: number) => { for (let i = 0; i < Math.ceil(seconds * 60); i++) world.step(1 / 60); };
  return { world, sounds, drawn, moved, step };
}

describe('aircraft presentation held voices and permanently inactive descendants', () => {
  it('a second live action preserves the first child voice until its own stop; reset stops each remaining voice once', () => {
    const room = setup(), page = setup();
    room.world.executeAction('radio1', true);
    page.world.hydratePresentation(room.world.presentationState(), 0);
    const first = page.sounds.find((s) => s.verb === 'start')!.key;
    room.step(1); page.step(1);
    room.world.executeAction('radio2', true);
    page.world.hydratePresentation(room.world.presentationState(), 1);
    page.step(2.1);
    expect(page.sounds.filter((s) => s.key === first && s.verb === 'stop')).toHaveLength(1);
    page.world.reset();
    const starts = page.sounds.filter((s) => s.verb === 'start');
    expect(starts).toHaveLength(2);
    for (const s of starts) expect(page.sounds.filter((v) => v.key === s.key && v.verb === 'stop')).toHaveLength(1);
  });

  it('a late join resumes an ongoing held loop, never past one-shot effects, and stops it at the original end', () => {
    const room = setup(), page = setup();
    room.world.executeAction('radio1', true); room.step(1);
    const state = room.world.presentationState();
    page.world.hydratePresentation(state);
    expect(page.sounds.filter((s) => s.verb === 'start')).toHaveLength(1);
    page.world.hydratePresentation(state);
    expect(page.sounds.filter((s) => s.verb === 'start')).toHaveLength(1);
    page.step(2.1);
    expect(page.sounds.filter((s) => s.verb === 'stop')).toHaveLength(1);
    page.world.reset();
    expect(page.sounds.filter((s) => s.verb === 'stop')).toHaveLength(1);
  });

  it('temporarily showing an aircraft parent preserves a permanently disabled child on live use and join', () => {
    const room = setup(), page = setup();
    room.world.executeAction('radio1', true);
    page.world.hydratePresentation(room.world.presentationState(), 0);
    expect(page.world.isActive(CHILD)).toBe(false);
    expect(page.drawn.get(PARENT)).toBe(true);
    expect(page.drawn.get(CHILD)).toBe(false);
    room.step(1);
    const joined = setup(); joined.world.hydratePresentation(room.world.presentationState());
    expect(joined.drawn.get(PARENT)).toBe(true);
    expect(joined.drawn.get(CHILD)).toBe(false);
  });

  it('a reconnect advances a known flight to the newer room age without replaying or abandoning its held voice', () => {
    const room = setup(), page = setup();
    room.world.executeAction('radio1', true);
    page.world.hydratePresentation(room.world.presentationState(), 0);
    room.step(1);
    page.world.hydratePresentation(room.world.presentationState());
    expect(page.world.presentationState().actions[0]!.age).toBeCloseTo(1);
    expect(page.sounds.filter((s) => s.verb === 'start')).toHaveLength(1);
    room.step(3);
    page.world.hydratePresentation(room.world.presentationState());
    expect(page.sounds.filter((s) => s.verb === 'stop')).toHaveLength(1);
    page.world.reset();
    expect(page.sounds.filter((s) => s.verb === 'stop')).toHaveLength(1);
  });

  it('a rewind before child start preserves permanent child flags and unrelated scene motion', () => {
    const room = setup(2), page = setup(2);
    room.world.executeAction('radio1', true); room.step(1);
    page.world.executeAction('radio1', false, true); page.step(2.5);
    page.world.setCamera([0, 0, 0]);
    expect(page.world.runDisplay('other_motion')).toBe(true);
    const other = page.world.nodePose(OTHER), moves = page.moved.filter((p) => p === OTHER).length;
    expect(moves).toBe(1);
    page.world.hydratePresentation(room.world.presentationState());
    expect(page.world.isActive(CHILD)).toBe(false);
    expect(page.drawn.get(CHILD)).toBe(false);
    expect(page.world.nodePose(OTHER)).toEqual(other);
    expect(page.moved.filter((p) => p === OTHER)).toHaveLength(moves);       // the rebuild moved nothing unrelated
  });

  it.each([2, 4])('a reconnect restores room age after the local flight ran ahead to %s seconds', (localAge) => {
    const room = setup(), page = setup();
    room.world.executeAction('radio1', true);
    page.world.hydratePresentation(room.world.presentationState(), 0);
    room.step(1); page.step(localAge);
    page.world.presentationState(); // Prune the finished local tree, as a live caller may do.
    page.world.hydratePresentation(room.world.presentationState());
    expect(page.world.running('flight')).toBe(true);
    expect(page.world.presentationState().actions[0]!.age).toBeCloseTo(1);
    const starts = page.sounds.filter((s) => s.verb === 'start');
    expect(starts).toHaveLength(2);
    expect(page.sounds.filter((s) => s.key === starts[0]!.key && s.verb === 'stop')).toHaveLength(1);
    page.step(2.1);
    expect(page.sounds.filter((s) => s.key === starts[1]!.key && s.verb === 'stop')).toHaveLength(1);
  });
});
