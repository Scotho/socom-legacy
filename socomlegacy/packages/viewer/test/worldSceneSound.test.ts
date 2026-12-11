// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CollisionOwner, EffectCondition, EffectOp, EffectProgram, GridParams, WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, type GroundData } from '../src/mover';
import type { MapMeta } from '../src/mapMeta';
import { SCENE_SOUND_CAMERA_NODE_PLACEHOLDER, SCENE_SOUND_MOVING_NODE_PLACEHOLDER, WorldState } from '../src/worldState';

/**
 * A scene program's `SOUND` on the page's world (`WorldState`'s host), no game data: the autostart runs MP71's
 * `seagull_squak1..4` and `doggy_ruff1..3` in miniature.
 *
 * - The place (`SCENE_SOUND_PLACE_READING`): `FUN_002659c0`'s new play (D:L112411-112462) starts the place at 0, adds the
 *   command's offset with flag 4 (`FUN_00309240`, D:L112423-112426), and with flag 2 carries it through the node's
 *   matrices up to the world (`FUN_0026f4e0` then `FUN_00310980`, D:L112446-112450; D:L212139-212147) -- the node's world
 *   origin for a gull, which has no polygons. Placed, it plays through the bank's +0x14 play with that point
 *   (D:L112458-112462), where `FUN_00342670` applies the sound's RANGE and pan (D:L241907-241950); with neither flag, or
 *   flag 2 and a node that does not resolve and no offset, through the +0x18 play without one. Was: the centre of the
 *   node's polygons' box, null (unplaced, full volume) for a node with none -- MP71's gulls everywhere at full volume.
 * - The emitters' loops: an autostart's `~` sound (MP71's `~DIST_DOGS` at `dog1`) is the audio's emitter's
 *   (`@s2u/sound` `zanimEmitters`, `GameAudio`'s placed loops), never played by the world's run -- as the effect
 *   runner's ambient runs skip them (`./effects`). Was: the world played each once, unplaced, at the match's start.
 */

const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR = 'worldmodel/floor', GULL = 'worldmodel/seagull2', DOG = 'worldmodel/dog1', GUNS = 'worldmodel/battle/guns';
const SKY = 'worldmodel/skydome', FLASH = 'worldmodel/skydome/flash1';
/** A placement's world matrix, row-major (row vectors: `flattenScene`'s `world`): a translation, and a quarter yaw. */
const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const yawed = (x: number, y: number, z: number): number[] => [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, x, y, z, 1];
const WORLDS = new Map<string, readonly number[]>([
  [FLOOR, at(0, 0, 0)], [GULL, at(2004.334, 50.6, 1733)], [DOG, at(2286.1, 181.232, 180.145)], ['worldmodel/battle', at(40, 0, 0)], [GUNS, yawed(50, 0, 0)],
  [SKY, at(1440, 0, 1440)], [FLASH, at(1440, 300, 1440)],
]);

function hull(): GroundData {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: FLOOR, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: FLOOR, first: 0, count: 1, flags: 0x1001 }];
  return packGround(params, [floor], owners);
}

const sound = (name: string, node: number, flags: number, extra: Partial<Extract<EffectOp, { op: 'sound' }>> = {}): EffectOp =>
  ({ op: 'sound', sound: name, node, volume: 1, flags, newPlay: (flags & 0x80) !== 0, ...extra });
/** An autostart (flags 0x21) whose one activation-1 sequence is `ops`, its root the node `root`. */
const autostart = (name: string, root: string, ops: EffectOp[]): EffectProgram =>
  ({ name, root: 1, flags: 0x21, nodes: ['NA', root], sequences: [{ name: 'NA', activation: 1, ops }] });

function meta(programs: EffectProgram[], extra: Partial<MapMeta> = {}): MapMeta {
  const paths = [FLOOR, GULL, DOG, 'worldmodel/battle', GUNS, SKY, FLASH];
  const instances = paths.map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  return {
    stem: 'SYN', actions: [], instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])), initial: [], diagnostics: [],
    scene: { destructibles: [], programs: programs.map((program) => ({ program, search: program.nodes.map(() => 0) })) },
    ...extra,
  };
}

type Heard = { name: string; path: string | null; volume: number; at: [number, number, number] | null };
function world(m: MapMeta): { world: WorldState; heard: Heard[] } {
  const ground = hull();
  const heard: Heard[] = [];
  const w = new WorldState(m, ground, groundGrid(ground), {
    sound: (name, path, volume, at?: [number, number, number] | null) => { heard.push({ name, path, volume, at: at ?? null }); },
  });
  w.runAutostartPrograms = true;
  w.autostartRandom = () => 0.5;
  w.applyInitial();
  return { world: w, heard };
}

describe("a scene program's SOUND on the page's world", () => {
  it("an autostart's `~` loop is the audio's emitter's: the world's run plays none of it; its `.` one-shots play", () => {
    const { world: w, heard } = world(meta([
      autostart('doggy_ruff1', 'dog1', [sound('~DIST_DOGS', 1, 0x82)]),
      autostart('seagull_squak2', 'seagull2', [sound('.SEABIRD_SQUAK', 1, 0x182)]),
    ]));
    w.step(0.1);
    expect(heard.map((h) => h.name)).toEqual(['.SEABIRD_SQUAK']);
    w.reset();                                                        // the round's restart runs them again: still none
    w.step(0.1);
    expect(heard.map((h) => h.name)).toEqual(['.SEABIRD_SQUAK', '.SEABIRD_SQUAK']);
  });

  it('a `~` sound outside an autostart run (an action, a death) still plays: the emitters hold only the autostarts\'', () => {
    const steam: EffectProgram = { name: 'steam_on', root: 1, flags: 0x20, nodes: ['NA', 'dog1'], sequences: [{ name: 'NA', activation: 1, ops: [sound('~STEAM', 1, 0x82)] }] };
    const m = meta([steam], { actions: [{ path: DOG, valve: 'steam_valve', anims: ['steam_on'] } as unknown as MapMeta['actions'][number]] });
    const { world: w, heard } = world(m);
    expect(w.executeAction('steam_valve', false, true)).toBe(true);
    expect(heard.map((h) => h.name)).toEqual(['~STEAM']);
  });

  it("a `~` sound in a program an autostart calls that is not itself an autostart reaches the sound hook: no emitter holds it", () => {
    // `zanimEmitters` takes only the activation-1 programs' own sounds, so the world does not suppress a callee's `~`.
    // A bare new play with no later re-place or stop of its name in the program keeps the one-shot path (`sound`); MP81's
    // real `sound_hook_N`, which re-places and stops its voice, holds a slot instead (the describe below).
    const soundHook: EffectProgram = { name: 'sound_hook_1', root: 1, flags: 0x20, nodes: ['NA', 'dog1'], sequences: [{ name: 'NA', activation: 1, ops: [sound('~CRANE', 1, 0x82)] }] };
    const { world: w, heard } = world(meta([autostart('swing_hook_1', 'dog1', [{ op: 'call', anim: 'sound_hook_1' }]), soundHook]));
    w.step(0.1);
    expect(heard.map((h) => h.name)).toEqual(['~CRANE']);
  });

  it("a `~` sound in an autostart that another autostart calls is its emitter's: neither run plays it", () => {
    // `zanimEmitters` holds every activation-1 program's own `~` at a node, however it is reached; played by the caller's run
    // too, it would sound twice (the emitter's loop and the world's once).
    const ruff = autostart('doggy_ruff1', 'dog1', [sound('~DIST_DOGS', 1, 0x82)]);
    const { world: w, heard } = world(meta([autostart('dogs_start', 'dog1', [{ op: 'call', anim: 'doggy_ruff1' }]), ruff]));
    w.step(0.1);
    expect(heard.map((h) => h.name)).toEqual([]);
  });

  it("a placed SOUND (flag 2) at a node with no polygons -- MP71's seagull2 -- plays at the node's world origin", () => {
    const { world: w, heard } = world(meta([autostart('seagull_squak2', 'seagull2', [sound('.SEABIRD_SQUAK', 1, 0x182)])], { worlds: WORLDS }));
    w.step(0.1);
    expect(heard).toEqual([{ name: '.SEABIRD_SQUAK', path: GULL, volume: 1, at: [2004.334, 50.6, 1733] }]);
    expect(w.placeOf(GULL)).toBeNull();                               // its polygons' box: none (was the sound's place)
  });

  it("flag 4's offset is carried through the node's matrix (mp6_battlesounds' 0x86); with no node flag it is the place itself", () => {
    const { world: w, heard } = world(meta([
      autostart('battle', 'guns', [
        sound('.MG_BURST', 1, 0x86, { offset: [0, 0, 10] }),
        sound('.FAR_GUNS', 1, 0x84, { offset: [5, 6, 7] }),
      ]),
    ], { worlds: WORLDS }));
    w.step(0.1);
    expect(heard.map((h) => [h.name, h.at])).toEqual([['.MG_BURST', [60, 0, 0]], ['.FAR_GUNS', [5, 6, 7]]]);
  });

  it('unplaced: flag 2 clear (no node read, though +16 names one), or a node no placement carries and no offset', () => {
    const lost: EffectProgram = { name: 'lost', root: 1, flags: 0x21, nodes: ['NA', 'seagull2', 'pipe'], sequences: [{ name: 'NA', activation: 1, ops: [
      sound('.BELL', 1, 0x80),                                         // flag 2 clear: the place is never set (D:L112446)
      sound('.HISS', 2, 0x82),                                         // `pipe` resolves nowhere (FUN_0026f4e0 returns 0)
      sound('.DRAIN', 2, 0x86, { offset: [0, -60, 30] }),              // Vigilance's water_drain: its bare offset
    ] }] };
    const { world: w, heard } = world(meta([lost], { worlds: WORLDS }));
    w.step(0.1);
    expect(heard.map((h) => [h.name, h.at])).toEqual([['.BELL', null], ['.HISS', null], ['.DRAIN', [0, -60, 30]]]);
  });

  it('a placed SOUND at a `camera` no placement carries plays unplaced, not at its bare offset (SCENE_SOUND_CAMERA_NODE_PLACEHOLDER)', () => {
    expect(SCENE_SOUND_CAMERA_NODE_PLACEHOLDER).toBe('unplaced');
    // mp6_battlesounds' near gunfire: `camera` + (200, 100, 0) -- whether the game's own camera node answers the name is unread.
    const battle: EffectProgram = { name: 'mp6_battlesounds', root: 0, flags: 0x21, nodes: ['NA', 'mp6_skydome', 'camera'], sequences: [{ name: 'NA', activation: 1, ops: [
      sound('.MG_NEAR', 2, 0x86, { offset: [200, 100, 0] }),
    ] }] };
    const { world: w, heard } = world(meta([battle], { worlds: WORLDS }));
    w.step(0.1);
    expect(heard.map((h) => [h.name, h.at])).toEqual([['.MG_NEAR', null]]);
  });

  it('a placed SOUND at a node a program holds at the camera (`translate_sky`) plays unplaced, as at a `camera` (MP73)', () => {
    // Sandstorm's shape: `translate_sky` (0x21) moves `skydome` to `camera` (`OBJECT_TRANSLATE_STATE`, +7 the reference),
    // and `mp73_battlesounds` plays `.EXP_DISTANT` (0x86) at `skydome` + (-600, 0, -120). The original's node stands at the
    // camera, so the sound plays that far from the listener; the port's sky stands at its rest (1440, 0, 1440), where the
    // place would be (840, 0, 1320) on the ground. The node is found from the data, whatever its name.
    const follow: EffectProgram = { name: 'translate_sky', root: 0, flags: 0x21, nodes: ['NA', 'skydome', 'camera'], sequences: [{ name: 'NA', activation: 1, ops: [
      { op: 'translate', node: 1, ref: 2, flags: 16, xyz: [0, 0, 0] },  // looped on the disc
    ] }] };
    const battle: EffectProgram = { name: 'mp73_battlesounds', root: 0, flags: 0x21, nodes: ['NA', 'skydome', 'flash1', 'seagull2'], sequences: [{ name: 'NA', activation: 1, ops: [
      sound('.EXP_DISTANT', 1, 0x86, { offset: [-600, 0, -120] }),
      sound('.EXP_FLASH', 2, 0x86, { offset: [0, 0, 10] }),          // a node under the moved one moves with it
      sound('.SEABIRD_SQUAK', 3, 0x82),                               // a node nothing moves keeps its place
    ] }] };
    const { world: w, heard } = world(meta([follow, battle], { worlds: WORLDS }));
    w.step(0.1);
    expect(heard.map((h) => [h.name, h.path, h.at])).toEqual([
      ['.EXP_DISTANT', SKY, null], ['.EXP_FLASH', FLASH, null], ['.SEABIRD_SQUAK', GULL, [2004.334, 50.6, 1733]],
    ]);
  });

  it("a node a program translates to another node than the camera keeps its place (the follow is the camera's only)", () => {
    const move: EffectProgram = { name: 'move_sky', root: 0, flags: 0x21, nodes: ['NA', 'skydome', 'seagull2'], sequences: [{ name: 'NA', activation: 1, ops: [
      { op: 'translate', node: 1, ref: 2, flags: 0, xyz: [0, 0, 0] },
    ] }] };
    const battle = autostart('battle', 'skydome', [sound('.EXP_DISTANT', 1, 0x86, { offset: [-600, 0, -120] })]);
    const { world: w, heard } = world(meta([move, battle], { worlds: WORLDS }));
    w.step(0.1);
    expect(heard.map((h) => h.at)).toEqual([[840, 0, 1320]]);
  });

  it("a gate's moving node plays at its rest origin: SCENE_SOUND_MOVING_NODE_PLACEHOLDER (the crane hook's moves now reach the world)", () => {
    expect(SCENE_SOUND_MOVING_NODE_PLACEHOLDER).toBe('restOrigin');
  });

  it("a node under a moved one plays where it stands now: the origin carried by the move (a door's leaf, `nodeMoved`)", () => {
    const { world: w, heard } = world(meta([autostart('battle', 'guns', [{ op: 'while', forever: true }, sound('.MG_BURST', 1, 0x82), { op: 'wait', seconds: 1, range: 0, frames: null }, { op: 'endWhile' }])], { worlds: WORLDS }));
    w.step(0.1);
    expect(heard.at(-1)!.at).toEqual([50, 0, 0]);
    w.nodeMoved('worldmodel/battle', at(0, 0, 100));                  // the parent moved 100 along z, from rest
    w.step(1.0); w.step(0.1);                                      // past the wait; the loop comes round on the next tick
    expect(heard.at(-1)!.at).toEqual([50, 0, 100]);
  });
});

/**
 * LATER 2025 (2) / 895 / 1347 (the crane-sound read s1-s4): MP81's `sound_hook_1` as the disc holds it, run by the page's
 * world. `swing_hook_1` (an autostart) calls it; `callbeast` writes `hook1_moving := 1` (dropped on a presentation run,
 * PF.R26: the page writes the valve, `./cranePage`) and starts `track_sound`: a forever WHILE around `IF hook1_moving == 1`
 * -> SOUND 0x0282 (a new play placed at the root, stop-on-exit), `WHILE hook1_moving == 1` around SOUND 0x0002 (a re-place)
 * -> ELSE SOUND 0x0102 (re-place, then stop), `WHILE hook1_moving == 0` (a wait). The host keeps one slot per run and
 * name (`FUN_0026e7c0` D:L117649-117695), as `FUN_002659c0` D:L112317-112511 acts on it: 0x80 stops the slot's voice and
 * starts one (D:L112451-112462), no 0x80 re-places it only while it holds one (D:L112365-112409), 0x100 stops it at once
 * (D:L112489-112509), 0x200 marks it stopped at the animation's end (D:L112360-112362, `FUN_0026fd20`).
 */
describe("MP81's `sound_hook_1` on the page's world: one held `~CRANE`, re-placed each tick, stopped and started by `hook1_moving`", () => {
  const HOOK = 'worldmodel/hook1';
  const moving = (operand: number): EffectCondition[] => [{ kind: 'valve', valve: 'hook1_moving', operation: 2, operand }];
  const crane = (flags: number): EffectOp => sound('~CRANE', -7, flags);
  const soundHook: EffectProgram = {
    name: 'sound_hook_1', root: 1, flags: 34, nodes: ['NA', 'hook1'], sequences: [
      { name: 'callbeast', activation: 1, ops: [{ op: 'valve', valve: 'hook1_moving', operation: 11, operand: 1 }, { op: 'callSequence', sequence: 'track_sound' }] },
      { name: 'track_sound', activation: 2, ops: [
        { op: 'while', forever: true },
        { op: 'if', conditions: moving(1) },
        crane(0x0282),
        { op: 'while', forever: false, conditions: moving(1) },
        crane(0x0002),
        { op: 'endWhile' },
        { op: 'else' },
        crane(0x0102),
        { op: 'while', forever: false, conditions: moving(0) },
        { op: 'endWhile' },
        { op: 'endif' },
        { op: 'endWhile' },
      ] },
    ],
  };
  const swingHook = autostart('swing_hook_1', 'hook1', [{ op: 'call', anim: 'sound_hook_1' }]);
  type Slot = { key: string; verb: 'start' | 'place' | 'stop'; name: string; at: [number, number, number] | null; volume: number };

  function craneWorld(valve: number): { w: WorldState; slots: Slot[]; heard: Heard[] } {
    const ground = hull();
    const slots: Slot[] = [], heard: Heard[] = [];
    const worlds = new Map(WORLDS);
    worlds.set(HOOK, at(1286.347, 130.5, 1877.293));                  // hook1's rest (research 176 s9.2)
    const m = meta([swingHook, soundHook], { worlds });
    m.instances.push({ id: m.instances.length, path: HOOK, node: 'hook1', modelName: 'worldmodel', root: HOOK } as MapMeta['instances'][number]);
    m.instanceByPath.set(HOOK, m.instances.length - 1);
    const w = new WorldState(m, ground, groundGrid(ground), {
      sound: (name, path, volume, where?: [number, number, number] | null) => { heard.push({ name, path, volume, at: where ?? null }); },
      soundSlot: (key, verb, name, where, volume) => { slots.push({ key, verb, name, at: where, volume }); },
    });
    w.runAutostartPrograms = true;
    w.autostartRandom = () => 0.5;
    w.setValve('hook1_moving', valve);                                // the page's write (`./cranePage` syncValves)
    w.applyInitial();
    return { w, slots, heard };
  }
  const verbs = (slots: readonly Slot[]): string[] => slots.map((s) => s.verb);

  it('(a) the valve at 1 over ten steps: one start at the hook, then one re-place a tick -- never a second play', () => {
    const { w, slots, heard } = craneWorld(1);
    for (let i = 0; i < 10; i++) w.step(1 / 60);
    expect(heard).toEqual([]);                                        // no one-shot `sound`: the slot holds the voice
    expect(verbs(slots).filter((v) => v === 'start')).toHaveLength(1);
    expect(verbs(slots)).toEqual(['start', ...new Array(11).fill('place')]);   // the start's tick re-places too (the inner WHILE)
    expect(slots[0]).toMatchObject({ name: '~CRANE', at: [1286.347, 130.5, 1877.293], volume: 1 });
    expect(new Set(slots.map((s) => s.key)).size).toBe(1);            // one slot: the run's `~CRANE`
  });

  it("(b) after `nodeMoved(hook, +Z)` the next re-place is the hook's rest origin plus that move (the hook, not the swing)", () => {
    const { w, slots } = craneWorld(1);
    w.step(1 / 60);
    w.nodeMoved(HOOK, at(0, 0, 115));                                 // half of hook1's 230 leg
    w.step(1 / 60);
    expect(slots.at(-1)).toMatchObject({ verb: 'place', at: [1286.347, 130.5, 1877.293 + 115] });
  });

  it('(c) the valve to 0: one stop on the second step after, and no start while it stays 0', () => {
    const { w, slots } = craneWorld(1);
    w.step(1 / 60);
    const before = slots.length;
    w.setValve('hook1_moving', 0);
    w.step(1 / 60);                                                   // the inner WHILE fails; on past ENDIF to the outer END_WHILE
    expect(verbs(slots.slice(before))).toEqual([]);
    w.step(1 / 60);                                                   // IF false -> ELSE: 0x0102, re-place then stop
    expect(verbs(slots.slice(before))).toEqual(['place', 'stop']);
    for (let i = 0; i < 10; i++) w.step(1 / 60);
    expect(verbs(slots.slice(before))).toEqual(['place', 'stop']);   // parked in `WHILE hook1_moving == 0`
  });

  it('(d) the valve back to 1: one start at the hook on the second step after, then a re-place a tick', () => {
    const { w, slots } = craneWorld(1);
    w.step(1 / 60);
    w.setValve('hook1_moving', 0);
    w.step(1 / 60); w.step(1 / 60);
    const before = slots.length;
    w.nodeMoved(HOOK, at(0, 0, 50));
    w.setValve('hook1_moving', 1);
    w.step(1 / 60);                                                   // leaves the wait loop; the outer END_WHILE ends the tick
    expect(verbs(slots.slice(before))).toEqual([]);
    w.step(1 / 60);
    expect(slots.slice(before)).toMatchObject([
      { verb: 'start', at: [1286.347, 130.5, 1877.293 + 50] }, { verb: 'place', at: [1286.347, 130.5, 1877.293 + 50] },
    ]);
    w.step(1 / 60);
    expect(verbs(slots.slice(before))).toEqual(['start', 'place', 'place']);
  });

  it("(e) the round's reset stops the slot (0x200: `FUN_0026fd20` at the animation's end), and the restarted set starts it again", () => {
    const { w, slots } = craneWorld(1);
    w.step(1 / 60);
    const key = slots[0]!.key;
    const before = slots.length;
    w.reset();                                                        // the valves cleared: the page writes it on its next frame
    expect(slots.slice(before, before + 1)).toEqual([{ key, verb: 'stop', name: '~CRANE', at: null, volume: 1 }]);
    w.setValve('hook1_moving', 1);
    w.step(1 / 60); w.step(1 / 60);
    expect(verbs(slots.slice(before + 1))).toContain('start');
    expect(slots.slice(before + 1).find((s) => s.verb === 'start')!.key).not.toBe(key);   // a new run, a new slot
  });

  it('R617 (2), WORLD_RESET_DROPS_SLOTS_ADAPTATION: a held loop with no 0x200 (a chopper\'s blades) is stopped by the reset, so the restarted run\'s is the one voice', () => {
    const blades: EffectProgram = {
      name: 'chopper_blades', root: 1, flags: 34, nodes: ['NA', 'hook1'], sequences: [
        { name: 'spin', activation: 1, ops: [crane(0x0082), { op: 'while', forever: true }, crane(0x0002), { op: 'endWhile' }] },
      ],
    };
    const ground = hull();
    const slots: Slot[] = [];
    const worlds = new Map(WORLDS);
    worlds.set(HOOK, at(1286.347, 130.5, 1877.293));
    const m = meta([autostart('fly', 'hook1', [{ op: 'call', anim: 'chopper_blades' }]), blades], { worlds });
    m.instances.push({ id: m.instances.length, path: HOOK, node: 'hook1', modelName: 'worldmodel', root: HOOK } as MapMeta['instances'][number]);
    m.instanceByPath.set(HOOK, m.instances.length - 1);
    const w = new WorldState(m, ground, groundGrid(ground), {
      sound: () => {}, soundSlot: (key, verb, name, where, volume) => { slots.push({ key, verb, name, at: where, volume }); },
    });
    w.runAutostartPrograms = true;
    w.autostartRandom = () => 0.5;
    w.applyInitial();
    for (let i = 0; i < 3; i++) w.step(1 / 60);
    const first = slots.find((s) => s.verb === 'start')!.key;
    w.reset();                                                        // the port's second world of a join (or a round's reset)
    for (let i = 0; i < 3; i++) w.step(1 / 60);
    const live = new Set<string>();
    for (const s of slots) { if (s.verb === 'start') live.add(s.key); else if (s.verb === 'stop') live.delete(s.key); }
    expect(live.has(first)).toBe(false);                              // the last run's voice dropped
    expect(live.size).toBe(1);                                        // one chopper voice
  });

  it('HELD_SLOT_ONE_SHOT_ADAPTATION: a hook lending no slot hears the start once as the one-shot it heard before, and no place or stop', () => {
    const ground = hull();
    const heard: Heard[] = [];
    const worlds = new Map(WORLDS);
    worlds.set(HOOK, at(1286.347, 130.5, 1877.293));
    const m = meta([swingHook, soundHook], { worlds });
    m.instances.push({ id: m.instances.length, path: HOOK, node: 'hook1', modelName: 'worldmodel', root: HOOK } as MapMeta['instances'][number]);
    m.instanceByPath.set(HOOK, m.instances.length - 1);
    const w = new WorldState(m, ground, groundGrid(ground), {
      sound: (name, path, volume, where?: [number, number, number] | null) => { heard.push({ name, path, volume, at: where ?? null }); },
    });
    w.runAutostartPrograms = true;
    w.autostartRandom = () => 0.5;
    w.setValve('hook1_moving', 1);
    w.applyInitial();
    for (let i = 0; i < 10; i++) w.step(1 / 60);
    w.setValve('hook1_moving', 0);
    for (let i = 0; i < 4; i++) w.step(1 / 60);
    expect(heard).toEqual([{ name: '~CRANE', path: HOOK, volume: 1, at: [1286.347, 130.5, 1877.293] }]);
  });

  it('with the valve never written (0): silent -- no start, no one-shot, nothing a tick (the port before the valve)', () => {
    const { w, slots, heard } = craneWorld(0);
    for (let i = 0; i < 10; i++) w.step(1 / 60);
    expect(slots).toEqual([]);
    expect(heard).toEqual([]);
  });
});
