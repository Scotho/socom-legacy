// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { EffectOp, EffectProgram } from '@s2u/scene';
import { bareMeta, WorldState } from '../src/worldState';
import { groundGrid, packGround } from '../src/mover';

function setup(flightFlags = 0, parentWait = 2) {
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
  const program = (name: string, ops: EffectOp[]): EffectProgram => ({ name, root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 'main', activation: 1, ops }] });
  const action = program('radio', [{ op: 'valve', valve: 'route', operation: 0x0b, operand: 1 },
    { op: 'call', anim: 'flight' }, { op: 'wait', seconds: parentWait, range: 0, frames: null }]);
  const flight = program('flight', [{ op: 'siScript', subs: [] },
    { op: 'valve', valve: 'counter', operation: 0x0c, operand: 1 },
    { op: 'wait', seconds: 0.5, range: 0, frames: null }, { op: 'call', anim: 'sound_marker' },
    { op: 'wait', seconds: 3, range: 0, frames: null }]);
  flight.flags = flightFlags;
  const meta = { ...bareMeta('SYN'), actions: [{ node: 'radio', type: 'SWITCH' as const, typeCode: 2, valve: 'radio', anims: ['radio'], team: null,
    range: 30, elevation: -1, points: 0, bitmap: 'action_helo.tif', path: 'worldmodel/radio', at: [0, 0, 0] as [number, number, number] }],
    scene: { destructibles: [], programs: [action, flight].map((p) => ({ program: p, search: [0] })) } };
  const heard: string[] = [];
  const world = new WorldState(meta, ground, groundGrid(ground), { call: (name) => heard.push(name) });
  return { world, heard };
}

describe('aircraft action presentation is isolated and hydratable', () => {
  it.each([false, true])('honors the shared child copy bit and finite instance limit (presentation=%s)', (presentation) => {
    for (const [flags, admitted] of [[0x22, 1], [0x40a2, 2]] as const) {
      const { world } = setup(flags, 0);
      for (let i = 0; i < 3; i++) {
        expect(world.executeAction('radio', true, presentation)).toBe(true);
        world.step(1 / 60); // finish the parent's zero-duration WAIT before its next admission
      }
      const value = () => presentation ? new Map(world.presentationState().valves).get('counter') : world.valve('counter');
      expect(value()).toBe(admitted);
      for (let i = 0; i < 4 * 60; i++) world.step(1 / 60);
      expect(world.executeAction('radio', true, presentation)).toBe(true);
      expect(value()).toBe(admitted + 1);
    }
  });
  it('keeps presentation counters across calls while authoritative valves stay untouched', () => {
    const { world } = setup();
    expect(world.actionHasFlight(0)).toBe(true);
    expect(world.executeAction('radio', false, true)).toBe(true);
    expect(world.presentationState().valves).toContainEqual(['counter', 1]);
    expect(world.valve('counter')).toBe(0);
    for (let i = 0; i < 4 * 60; i++) world.step(1 / 60);
    expect(world.executeAction('radio', false, true)).toBe(true);
    expect(world.presentationState().valves).toContainEqual(['counter', 2]);
    expect(world.valve('route')).toBe(0);
    world.reset();
    expect(world.presentationState().actions).toEqual([]);
    expect(world.presentationState().valves).not.toContainEqual(['counter', 2]);
  });

  it('hydrates the complete called tree at its current phase silently, once, and keeps later progress', () => {
    const room = setup();
    room.world.executeAction('radio', false, false);
    for (let i = 0; i < 60; i++) room.world.step(1 / 60);
    const state = room.world.presentationState();
    expect(state.actions).toHaveLength(1);
    const page = setup();
    page.world.hydratePresentation(state);
    expect(page.heard).toEqual([]);
    expect(page.world.running('flight')).toBe(true);
    expect(page.world.valve('counter')).toBe(0);
    page.world.hydratePresentation(state);
    for (let i = 0; i < 3 * 60; i++) page.world.step(1 / 60);
    expect(page.heard).toEqual([]);
    expect(page.world.running('flight')).toBe(false);
    expect(page.world.presentationState().valves).toContainEqual(['counter', 1]);
  });
});
