import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../src/simMap';
import { DoorSet, pickDoor, type DoorSpec } from '../src/doors';
import { segmentHits } from '@s2u/scene';
import { groundGrid, isCameraClassSurface, Walker, TICK, BODY_RADIUS, type WalkInput } from '../src/mover';

/**
 * The doors (socomlegacy/docs/research/92-doors.md): the owner's play test of 2026-09-29 -- "opening doors: I can see the
 * action but they do not open or close". Frostfire's `bdoor_4` is research 24's leaf between B's region and the
 * building (x 576-589, z 1117-1118): shut it stops the SEAL (walk.test.ts pins that); the action on it must swing it
 * open and let the SEAL through, and a second action must shut it again.
 */

const MP2 = fixture('RUN/MP2.ZDB');
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
/** The yaw that faces from (x, z) toward (tx, tz) (`camera.ts`: the camera looks down its own -z). */
const facing = (x: number, z: number, tx: number, tz: number): number => Math.atan2(-(tx - x), -(tz - z)) * 180 / Math.PI;

const MP6 = fixture('RUN/MP6.ZDB');
describe.skipIf(!MP6)(`Desert Glory's door${MP6 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('cdoor1 swings open with the metal door\'s sound and shuts again', () => {
    const map = simMapFromBytes(MP6!, 'RUN/MP6.ZDB');
    const sounds: string[] = [];
    const doors = new DoorSet(map.doors ?? [], map.ground, { sound: (name) => sounds.push(name) });
    expect(doors.specs.map((d) => d.node)).toEqual(['cdoor1']);
    const rest = doors.leaf(0).map((p) => Float32Array.from(p));
    expect(doors.use(0)).toBe(true);
    for (let k = 0; k < 10 / TICK && doors.state(0).busy; k++) doors.step(TICK);
    expect(doors.state(0).open).toBe(true);
    expect(sounds[0]).toBe('.DOOR_METAL_OPN');
    const far = Math.max(...doors.leaf(0).flatMap((p, a) => Array.from(p, (v, k) => Math.abs(v - rest[a]![k]!))));
    expect(far).toBeGreaterThan(10);
    doors.use(0);
    for (let k = 0; k < 10 / TICK && doors.state(0).busy; k++) doors.step(TICK);
    expect(doors.state(0).open).toBe(false);
    doors.leaf(0).forEach((p, a) => p.forEach((v, k) => expect(v).toBeCloseTo(rest[a]![k]!, 3)));
  });

  it("DF-4: singleDoor_right's CALL_ANIMATION reaches the call hook -- okforhostages after the open's swing, not_okforhostages after the close's (Seq_Data +404 / +724; research 175 s5.1)", () => {
    const map = simMapFromBytes(MP6!, 'RUN/MP6.ZDB');
    const calls: [string, string][] = [];
    const doors = new DoorSet(map.doors ?? [], map.ground, { call: (door, anim) => calls.push([door.node, anim]) });
    expect(doors.use(0)).toBe(true);
    for (let k = 0; k < 0.5 / TICK; k++) doors.step(TICK);
    expect(calls).toEqual([]);                                      // the swing (1 s) runs first: the CALL follows it
    for (let k = 0; k < 10 / TICK && doors.state(0).busy; k++) doors.step(TICK);
    expect(calls).toEqual([['cdoor1', 'okforhostages']]);
    doors.use(0);
    for (let k = 0; k < 10 / TICK && doors.state(0).busy; k++) doors.step(TICK);
    expect(calls).toEqual([['cdoor1', 'okforhostages'], ['cdoor1', 'not_okforhostages']]);
  });
});

/**
 * DF-4 (research 175 s5.1, research 92): a door program's `CALL_ANIMATION` is the generic command's (`FUN_0025d5c0`
 * D:L107487-107779: the callee named in the running animation's own names, `FUN_0026e650` D:L107575, started by
 * `FUN_002734b0` with no context when the command's flags add no entry, D:L107763-107765) -- the door host hands it to
 * its `call` hook, under the program's own IF, and runs nothing of it itself. No disc data.
 */
describe("DF-4: a door program's CALL_ANIMATION goes to the call hook", () => {
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const spec = (): DoorSpec => ({
    index: 0, node: 'cell', path: 'worldmodel/cell', valve: 'cell', range: 30, elevation: -1, local: IDENTITY, parent: IDENTITY, owners: [],
    sweep: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
    programs: [{
      name: 'singleDoor_test', root: 0, flags: 0xa2, nodes: [],
      sequences: [
        { name: 'seq_0', activation: 1, ops: [
          { op: 'if', conditions: [{ kind: 'valve', valve: 'NA', operation: 2, operand: 0, context: true }] },
          { op: 'callSequence', sequence: 'open' }, { op: 'else' }, { op: 'callSequence', sequence: 'close' }, { op: 'endif' },
        ] },
        { name: 'open', activation: 2, ops: [
          { op: 'valve', valve: 'NA', operation: 0x0b, operand: 1, context: true },
          { op: 'if', conditions: [{ kind: 'valve', valve: 'cell', operation: 2, operand: 1 }] }, { op: 'call', anim: 'okfor' }, { op: 'endif' },
        ] },
        { name: 'close', activation: 2, ops: [
          { op: 'valve', valve: 'NA', operation: 0x0b, operand: 0, context: true },
          { op: 'if', conditions: [{ kind: 'valve', valve: 'cell', operation: 2, operand: 0 }] }, { op: 'call', anim: 'notok' }, { op: 'endif' },
        ] },
      ],
    }],
  });

  it("the open calls okfor and the close notok, each once, under the program's IF on the valve it set; a door with no hook runs as before", () => {
    const calls: [string, string][] = [];
    const doors = new DoorSet([spec()], null, { call: (door, anim) => calls.push([door.path, anim]) });
    expect(doors.use(0)).toBe(true);
    for (let k = 0; k < 60 && doors.state(0).busy; k++) doors.step(TICK);
    expect(calls).toEqual([['worldmodel/cell', 'okfor']]);
    expect(doors.use(0)).toBe(true);
    for (let k = 0; k < 60 && doors.state(0).busy; k++) doors.step(TICK);
    expect(calls).toEqual([['worldmodel/cell', 'okfor'], ['worldmodel/cell', 'notok']]);
    const bare = new DoorSet([spec()], null);
    expect(bare.use(0)).toBe(true);
    for (let k = 0; k < 60 && bare.state(0).busy; k++) bare.step(TICK);
    expect(bare.state(0).open).toBe(true);
  });
});

describe.skipIf(!MP2)(`Frostfire's doors${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const map = MP2 ? simMapFromBytes(MP2, 'RUN/MP2.ZDB') : null;

  it('are its three DOOR actions, each on its node with the leaf\'s polygons, a valve and its swing', () => {
    const doors = map!.doors ?? [];
    expect(doors.map((d) => d.node)).toEqual(['bdoor_4', 'wdoor_1', 'wdoor_2']);
    for (const d of doors) {
      expect(d.owners.length, d.node).toBeGreaterThan(0);
      expect(d.programs.length, d.node).toBeGreaterThan(0);
      expect(d.valve, d.node).not.toBe('');
      expect(d.range).toBe(30);
    }
  });

  it('bdoor_4 stops the SEAL shut; used, it swings open and lets it through; used again it shuts, and stops it again', () => {
    const doors = new DoorSet(map!.doors ?? [], map!.ground);
    const i = doors.specs.findIndex((d) => d.node === 'bdoor_4');
    const walkAt = (): Walker => {
      const w = new Walker(groundGrid(map!.ground));
      expect(w.place(582.5, 142 + 15.4, 1135)).toBe(true);
      w.state.yaw = facing(582.5, 1135, 582.5, 1000);
      return w;
    };
    // Shut: the leaf stops it short (walk.test.ts's check) -- SEGMENT-BODY (re-judged; was a body's radius): where the
    // centre line (5.39; the head line takes the muzzle only prone) first crosses it, plus at most a tick's move.
    let w = walkAt();
    for (let k = 0; k < 120; k++) w.tick(FORWARD);
    expect(w.state.z).toBeGreaterThan(1118 + 4.5);
    expect(w.state.z).toBeLessThan(1118 + 7.5);
    expect(BODY_RADIUS).toBe(3.5);
    expect(doors.state(i).open).toBe(false);

    // The action, from where the SEAL stands: the swing runs, then the door is open and at rest.
    expect(doors.use(i, [w.state.x, w.state.y, w.state.z])).toBe(true);
    expect(doors.state(i).busy).toBe(true);
    expect(doors.use(i, [w.state.x, w.state.y, w.state.z])).toBe(false);          // refused mid-swing (FUN_002b44e0)
    for (let k = 0; k < 10 / TICK && doors.state(i).busy; k++) doors.step(TICK);
    expect(doors.state(i)).toMatchObject({ open: true, busy: false });
    w = walkAt();
    for (let k = 0; k < 180; k++) w.tick(FORWARD);
    expect(w.state.z).toBeLessThan(1110);                                           // through the doorway

    // Again: it shuts, and the leaf stops the SEAL once more.
    expect(doors.use(i, [582.5, 142, 1130])).toBe(true);
    for (let k = 0; k < 10 / TICK && doors.state(i).busy; k++) doors.step(TICK);
    expect(doors.state(i)).toMatchObject({ open: false, busy: false });
    w = walkAt();
    for (let k = 0; k < 120; k++) w.tick(FORWARD);
    expect(w.state.z).toBeGreaterThan(1118);
  });

  it('the swing plays the door\'s sound and moves the drawn leaf with the hull, back to where it was when shut', () => {
    const sounds: string[] = [];
    let last: Float32Array | null = null;
    const doors = new DoorSet(map!.doors ?? [], map!.ground, { sound: (name) => sounds.push(name), moved: (_d, m) => { last = m; } });
    const i = doors.specs.findIndex((d) => d.node === 'bdoor_4');
    doors.use(i, [582.5, 142, 1130]);
    for (let k = 0; k < 10 / TICK && doors.state(i).busy; k++) doors.step(TICK);
    expect(sounds.length).toBeGreaterThan(0);
    expect(last).not.toBeNull();
    const open = Array.from(last!);
    expect(open.some((v, k) => Math.abs(v - (k % 5 === 0 ? 1 : 0)) > 0.1)).toBe(true);   // not the identity: it turned
    doors.use(i, [582.5, 142, 1130]);
    for (let k = 0; k < 10 / TICK && doors.state(i).busy; k++) doors.step(TICK);
    Array.from(last!).forEach((v, k) => expect(v).toBeCloseTo(k % 5 === 0 ? 1 : 0, 3));   // shut: the identity again
  });

  it('is picked as the game picks it: the reticle on the leaf, the SEAL within its range', () => {
    const doors = new DoorSet(map!.doors ?? [], map!.ground);
    const grid = groundGrid(map!.ground);
    const i = doors.specs.findIndex((d) => d.node === 'bdoor_4');
    // From B's side, the eye at 1135 looking north at the leaf: picked.
    expect(pickDoor(doors, grid, [582.5, 157.4, 1135], [582.5, 157.4, 135], [582.5, 142, 1135])).toBe(i);
    // Looking away (south): nothing.
    expect(pickDoor(doors, grid, [582.5, 157.4, 1135], [582.5, 157.4, 2135], [582.5, 142, 1135])).toBeNull();
    // Looking at it from past its range (60 units back): nothing.
    expect(pickDoor(doors, grid, [582.5, 157.4, 1178], [582.5, 157.4, 178], [582.5, 142, 1178])).toBeNull();
    // Before wdoor_2: 20 short of its node, looking along +z, 1 u onto the leaf (x 896.5: the slab's face alone at 20).
    const w2 = doors.specs.findIndex((d) => d.node === 'wdoor_2');
    expect(pickDoor(doors, grid, [896.5, 115.4, 975], [896.5, 115.4, 1975], [896.5, 100, 975])).toBe(w2);
    // hud.spec.ts's own stand, x 897.5, is the exact edge the slab's face shares with `warehouse/wintdi`'s: two kept front
    // faces of two models at one distance. `FUN_005aa6e0` keeps the earlier of a tie in `FUN_002d2890`'s list
    // (D:L464165-464166), whose node order (`FUN_002d4780`'s walk) is unread -- LIST-ORDER DEPENDENT, so no winner is
    // pinned here; PC 1's r0004 capture flips door and wall at this spot with the camera's jiggle (hud.spec.ts, LATER
    // 1246). Pinned: the tie itself (research 92 section 4).
    const edge = segmentHits(grid, [897.5, 115.4, 975], [897.5, 115.4, 1975], isCameraClassSurface)
      .filter((h) => h.t * 1000 <= 20.5 && (h.poly.cameratype & 3) !== 1);
    expect(edge.map((h) => h.owner.path).sort()).toEqual(['worldmodel/warehouse/wintdi', 'worldmodel/wdoor_2/door1=door1/door_slab']);
    expect(edge[0]!.t).toBe(edge[1]!.t);
    // Open, the doorway is empty: looking through it picks nothing; looking at the swung leaf picks it (e2e's pose).
    const opened = new DoorSet(doors.specs, map!.ground);
    opened.use(i);
    for (let k = 0; k < 10 / TICK && opened.state(i).busy; k++) opened.step(TICK);
    expect(pickDoor(opened, grid, [582.5, 157.4, 1135], [582.5, 157.4, 135], [582.5, 142, 1135])).toBeNull();
    const d: [number, number] = [589.9 - 584, 1110.6 - 1125], n = Math.hypot(...d);
    expect(pickDoor(opened, grid, [584, 163.5, 1125], [584 + d[0] / n * 1000, 163.5, 1125 + d[1] / n * 1000], [584, 142, 1125])).toBe(i);
    opened.use(i);
    for (let k = 0; k < 10 / TICK && opened.state(i).busy; k++) opened.step(TICK);
    // Mid-swing it is not offered (FUN_002b46f0).
    doors.use(i, [582.5, 142, 1135]);
    doors.step(TICK);
    expect(pickDoor(doors, grid, [582.5, 157.4, 1135], [582.5, 157.4, 135], [582.5, 142, 1135])).toBeNull();
  });

  it('carries its state on the wire: the server\'s doors, applied on a page, stand where the server\'s do', () => {
    const server = new DoorSet(map!.doors ?? [], map!.ground);
    const page = new DoorSet(map!.doors ?? [], null);
    const i = server.specs.findIndex((d) => d.node === 'bdoor_4');
    expect(server.wire().every((d) => d.valve === 0 && d.phase === 255)).toBe(true);
    server.use(i, [582.5, 142, 1130]);
    server.step(TICK * 6);
    const mid = server.wire()[i]!;
    expect(mid.valve === 1 || mid.phase < 255).toBe(true);
    for (let k = 0; k < 10 / TICK && server.state(i).busy; k++) server.step(TICK);
    page.applyWire(server.wire());
    for (let k = 0; k < 10 / TICK && page.state(i).busy; k++) page.step(TICK);
    expect(page.state(i).open).toBe(true);
    expect(page.wire()).toEqual(server.wire());
  });
});

describe('a door\'s SOUND plays at the command\'s own volume (FUN_002659c0 112363-112416: flag 0x10\'s f32 at +8)', () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const spec = (volume: number): DoorSpec => ({
    index: 0, node: 'leaf', path: 'leaf', valve: 'v', range: 10, elevation: -1, local: I, parent: I, owners: [],
    sweep: { minX: -1, maxX: 1, minZ: -1, maxZ: 1 },
    programs: [{ name: 'swing', root: 0, flags: 0, nodes: ['NA'],
      sequences: [{ name: 's0', activation: 1, ops: [{ op: 'sound', sound: '.DOOR_WOOD_OPEN', node: 0, volume }] }] }],
  });
  for (const volume of [0.4, 1, 2.5]) {
    it(`a command's ${volume} reaches the page's sound hook`, () => {
      const heard: [string, number][] = [];
      const doors = new DoorSet([spec(volume)], null, { sound: (name, _at, v) => heard.push([name, v]) });
      expect(doors.use(0)).toBe(true);
      for (let k = 0; k < 10 && doors.state(0).busy; k++) doors.step(TICK);
      expect(heard).toEqual([['.DOOR_WOOD_OPEN', volume]]);
    });
  }
});
