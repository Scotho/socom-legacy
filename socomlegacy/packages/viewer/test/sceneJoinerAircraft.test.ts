// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Zar, parseZdb, zdbMember } from '@s2u/archive';
import { parseSceneGraph, type EffectOp, type EffectProgram } from '@s2u/scene';
import { readMapMeta, type MapMeta } from '../src/mapMeta';
import { groundGrid, packGround } from '../src/mover';
import { bareMeta, WorldState } from '../src/worldState';

/**
 * JOIN_SILENT_READING on an aircraft (research 174 section 11.7): a joiner is sent no journal, so nothing on his page flies
 * the aircraft; the room's world state still lists its node ON for the strike's length. The page leaves such a node out of
 * the DRAWING until a strike of its own shows it -- its flag stays the room's, and nothing else the welcome lays is hidden.
 */
const AIRCRAFT = 'worldmodel/aircraft', PART = `${AIRCRAFT}/disabled_part`, ROTOR = `${AIRCRAFT}/rotor`, WRECK = 'worldmodel/wreck', LAMP = 'worldmodel/lamp', PLAIN = 'worldmodel/plain';
const PATHS = [AIRCRAFT, PART, ROTOR, WRECK, LAMP, PLAIN];
const wait = (seconds: number): EffectOp => ({ op: 'wait', seconds, range: 0, frames: null });
const program = (name: string, nodes: string[], ops: EffectOp[]): EffectProgram => ({ name, root: 1, flags: 0xa2, nodes: ['NA', ...nodes], sequences: [{ name: 'main', activation: 1, ops }] });

/** A world and its drawing: `visible` as `WorldView.setNodeActive` takes it, over the node and all under it. */
function drawnWorld(meta: MapMeta, paths: readonly string[]) {
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
  const drawn = new Map(paths.map((p) => [p, true]));
  const world = new WorldState(meta, ground, groundGrid(ground), {
    visible: (path, on) => { for (const p of drawn.keys()) if (p === path || p.startsWith(`${path}/`)) drawn.set(p, on); } });
  world.applyInitial();
  return { world, drawn, step: (s: number) => { for (let i = 0; i < Math.round(s * 60); i++) world.step(1 / 60); } };
}
function synthetic() {
  // The strike: a lamp off for its length, the aircraft flown (on, then off), a wreck left standing for the round.
  const programs = [program('radio', ['lamp'], [{ op: 'active', node: 1, on: false }, { op: 'call', anim: 'flight' }]),
    program('flight', ['aircraft', 'wreck'], [{ op: 'siScript', subs: [{ flags: 0, node: 1, script: 0, offset: [0, 0, 0] }] }, { op: 'active', node: 1, on: true },
      { op: 'active', node: 2, on: true }, wait(3), { op: 'active', node: 1, on: false }]),
    program('switch', ['plain'], [{ op: 'active', node: 1, on: true }])];
  const instances = PATHS.map((path, id) => ({ id, path, node: path.split('/').at(-1)!, modelName: 'worldmodel', root: path }));
  const meta = { ...bareMeta('SYN'), instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])),
    initial: [AIRCRAFT, PART, WRECK, PLAIN, LAMP].map((path) => ({ path, deactivate: path !== LAMP, saveActive: true, saveTransform: false, saveParent: false })),
    actions: ['radio', 'switch'].map((name) => ({ node: name, type: 'SWITCH' as const, typeCode: 2, valve: name, anims: [name], team: null, range: 30, elevation: -1,
      points: 0, bitmap: '', path: PLAIN, at: [0, 0, 0] as [number, number, number] })),
    scene: { destructibles: [], programs: programs.map((p) => ({ program: p, search: [0, 0] })) } };
  return drawnWorld(meta, PATHS);
}

describe("a joiner's page and a strike in progress", () => {
  it('the aircraft the welcome lists on is not drawn; its flag is the room\'s, and the wreck, the lamp and a switch\'s node are as laid', () => {
    const room = synthetic(), page = synthetic();
    room.world.executeAction('switch', true); room.world.executeAction('radio', true); room.step(1);
    expect(room.world.isActive(AIRCRAFT)).toBe(true);
    page.world.applyWire(room.world.wireAll(), true);
    expect(page.world.isActive(AIRCRAFT)).toBe(true);
    expect([AIRCRAFT, ROTOR, PART].map((p) => page.drawn.get(p))).toEqual([false, false, false]);
    expect([WRECK, LAMP, PLAIN].map((p) => page.drawn.get(p))).toEqual([true, false, true]);
    // A state named while the strike runs (another node changed) draws it no more than the welcome did.
    room.world.setActive(PLAIN, false);
    page.world.applyWire(room.world.wireAll(), false);
    expect([AIRCRAFT, WRECK, PLAIN].map((p) => page.drawn.get(p))).toEqual([false, true, false]);
  });

  it('a joiner between the press and the aircraft\'s own ON is shown none either (the state naming it comes later)', () => {
    const room = synthetic(), page = synthetic();
    page.world.applyWire(room.world.wireAll(), true);
    room.world.executeAction('radio', true); room.step(1);
    page.world.applyWire(room.world.wireAll(), false);
    expect(page.drawn.get(AIRCRAFT)).toBe(false);
  });

  it('the next strike draws it from its own tree, its disabled part still off, and takes it away at its end', () => {
    const room = synthetic(), page = synthetic();
    room.world.executeAction('radio', true); room.step(1);
    page.world.applyWire(room.world.wireAll(), true);
    room.step(3);
    page.world.applyWire(room.world.wireAll(), false);
    expect(page.world.isActive(AIRCRAFT)).toBe(false);
    room.world.executeAction('radio', true);
    page.world.hydratePresentation(room.world.presentationState(), 0);
    page.world.applyWire(room.world.wireAll(), false);
    expect([AIRCRAFT, ROTOR, PART].map((p) => page.drawn.get(p))).toEqual([true, true, false]);
    page.step(3.1);                                                      // the page's tree ends before the room's state says so
    expect(page.drawn.get(AIRCRAFT)).toBe(false);
  });

  it('a page there at the press is drawn as before, and the reset forgets it all', () => {
    const room = synthetic(), page = synthetic();
    room.world.executeAction('radio', true);
    page.world.hydratePresentation(room.world.presentationState(), 0);
    page.world.applyWire(room.world.wireAll(), false);
    expect(page.drawn.get(AIRCRAFT)).toBe(true);
    page.world.reset();
    expect([AIRCRAFT, WRECK, LAMP].map((p) => page.drawn.get(p))).toEqual([false, false, true]);
  });

  it("the reset hides what a strike left drawn when the room's state has the aircraft off already, its parts with it", () => {
    const room = synthetic(), page = synthetic();
    room.world.executeAction('radio', true);
    page.world.hydratePresentation(room.world.presentationState(), 0);
    page.world.applyWire(room.world.wireAll(), false);
    room.step(4);                                                        // the strike over in the room; the page drew no frame
    page.world.applyWire(room.world.wireAll(), false);
    expect(page.world.isActive(AIRCRAFT)).toBe(false);
    page.world.reset();
    expect([AIRCRAFT, ROTOR, PART, WRECK, LAMP].map((p) => page.drawn.get(p))).toEqual([false, false, false, false, true]);
  });
});

const disc = process.env.SOCOM_DISC;
describe.skipIf(!disc || !existsSync(resolve(disc, 'RUN/MP73.ZDB')))('on the disc (SOCOM_DISC required)', () => {
  it.each([['MP62', 'worldmodel/f18_plane', 8], ['MP73', 'worldmodel/chopper1', 8], ['MP82', 'worldmodel/f18_plane', 8]] as const)(
    '%s: the node its radio flies, and only that node, is left out of a mid-strike joiner\'s drawing', (map, aircraft, at) => {
      const bytes = new Uint8Array(readFileSync(resolve(disc!, `RUN/${map}.ZDB`))), toc = parseZdb(bytes);
      const meta = readMapMeta(bytes, toc, map, parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${map}_GEO.ZED`))));
      const paths = meta.instances.map((i) => i.path);
      const probe = drawnWorld(meta, paths).world;
      const radios = meta.actions.map((_, i) => i).filter((i) => probe.actionHasFlight(i));
      expect(radios.length).toBeGreaterThan(0);
      for (const radio of radios) {
        const room = drawnWorld(meta, paths), page = drawnWorld(meta, paths);
        expect(room.world.executeAction(meta.actions[radio]!.valve, true)).toBe(true);
        room.step(at);
        const on = room.world.states().filter((s) => s.active).map((s) => s.path);
        expect(on).toContain(aircraft);
        page.world.applyWire(room.world.wireAll(), true);
        expect(page.drawn.get(aircraft)).toBe(false);
        for (const p of on) if (p !== aircraft) expect(page.drawn.get(p), p).toBe(true);
        for (let s = at; s < 80; s += 10) {                              // what the strike leaves is laid for whoever joins after
          room.step(10);
          const late = drawnWorld(meta, paths);
          late.world.applyWire(room.world.wireAll(), true);
          for (const st of room.world.states()) if (st.active && st.path !== aircraft) expect(late.drawn.get(st.path), st.path).toBe(true);
        }
      }
    });
});
