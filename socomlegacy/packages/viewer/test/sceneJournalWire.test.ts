// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { EffectOp, EffectProgram } from '@s2u/scene';
import { ActionPage } from '../src/actionPage';
import { applyJoinState, type JoinSinks } from '../src/joinState';
import { replayKeptEvents } from '../src/net/keptEvents';
import { JOIN_STATE_VERSION, TICK_HZ, type JoinWire, type Rules, type ScenePresentationWire, type ServerEvent } from '../src/net/protocol';
import { agedJoin } from '../src/netPage';
import { emptyFold, foldedJoin, foldEvent } from '../src/replay/fold';
import { bareMeta, WorldState } from '../src/worldState';
import { groundGrid, packGround } from '../src/mover';

/**
 * Protocol 24 (lane MAPS, Sandstorm piece 6; `SCENE_PRESENTATION_JOURNAL_ADAPTATION`): the journal's plumbing between the
 * room and the world -- the fourth fresh review's F2. The room's own half (the `action` event's `presentation`, the join
 * envelope's `scenePresentation`) is match `radioMaterialAdmission.devdisc.test.ts`'s, on MP73. Here: the page's
 * `ActionPage` lays an `action`'s journal on its world (a kept one only marks the use); the join envelope hands it to its
 * sink with the welcome's tick; a kept welcome's ages move with `agedJoin`; a replay's fold keeps the newest journal, ages
 * it to the seek's target and drops it at a round's start and an abandon; and a welcome's rebuild followed by the live
 * `action` of the same tree starts nothing twice.
 */
const journal = (age = 0, id = 1): ScenePresentationWire => ({
  valves: [['route', 1]],
  actions: [{ id, action: 0, age, valves: [['route', 0]] }],
});
const action = (presentation?: ScenePresentationWire): Extract<ServerEvent, { type: 'action' }> =>
  ({ type: 'action', action: 0, by: 2, ...(presentation ? { presentation } : {}) });

describe("the page's ActionPage and an aircraft action's journal", () => {
  const stubWorld = () => ({
    meta: { actions: [{ node: 'radio', valve: 'radio', anims: ['radio'], type: 'SWITCH', typeCode: 2 }] },
    program: () => undefined,
    hydratePresentation: vi.fn(),
    executeAction: vi.fn(() => true),
    markUsed: vi.fn(),
  });

  it("an action carrying the room's journal is laid from it (hydratePresentation with the action), its use marked; no plain run", () => {
    const world = stubWorld();
    const page = new ActionPage({ world: () => world as never, feet: () => [0, 0, 0], aim: () => null, net: () => null });
    const j = journal();
    page.event(action(j));
    expect(world.hydratePresentation).toHaveBeenCalledWith(j, 0);
    expect(world.executeAction).not.toHaveBeenCalled();
    expect(world.markUsed).toHaveBeenCalledWith(0);
  });

  it('a kept one (the welcome laid the world already) marks the use and lays nothing', () => {
    const world = stubWorld();
    const page = new ActionPage({ world: () => world as never, feet: () => [0, 0, 0], aim: () => null, net: () => null });
    replayKeptEvents([action(journal())], (ev) => page.event(ev));
    expect(world.hydratePresentation).not.toHaveBeenCalled();
    expect(world.executeAction).not.toHaveBeenCalled();
    expect(world.markUsed).toHaveBeenCalledWith(0);
  });

  it('an action with no journal is the plain presentation run, as before', () => {
    const world = stubWorld();
    const page = new ActionPage({ world: () => world as never, feet: () => [0, 0, 0], aim: () => null, net: () => null });
    page.event(action());
    expect(world.hydratePresentation).not.toHaveBeenCalled();
    expect(world.executeAction).toHaveBeenCalledWith('radio', false, true);
  });
});

describe('the join envelope and the kept welcome', () => {
  const sinks = (got: unknown[]): JoinSinks => ({
    screens: () => {}, projectile: () => {}, corpse: () => {}, ghost: () => {},
    scenePresentation: (state, tick) => got.push([state, tick]),
  });
  const envelope = (scenePresentation?: ScenePresentationWire): JoinWire =>
    ({ v: JOIN_STATE_VERSION, projectiles: [], corpses: [], ghosts: [], ...(scenePresentation ? { scenePresentation } : {}) });

  it("hands the journal to its sink with the welcome's tick; an envelope with none calls nothing", () => {
    const got: unknown[] = [];
    const j = journal(2);
    applyJoinState(envelope(j), 0, 480, sinks(got), {} as Rules);
    applyJoinState(envelope(), 0, 500, sinks(got), {} as Rules);
    expect(got).toEqual([[j, 480]]);
  });

  it("a kept welcome `since` ticks older ages each tree by since / TICK_HZ seconds, the envelope's own untouched", () => {
    const j = journal(2);
    const aged = agedJoin(envelope(j), 90);
    expect(aged.scenePresentation!.actions[0]!.age).toBeCloseTo(2 + 90 / TICK_HZ, 12);
    expect(j.actions[0]!.age).toBe(2);
    expect(agedJoin(envelope(), 90).scenePresentation).toBeUndefined();
  });
});

describe("a replay's seek and the journal", () => {
  const roundStart = (tick: number): ServerEvent => ({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: tick } as ServerEvent);

  it("keeps the newest action's journal, aged to the target, deep-copied; a plain action changes nothing", () => {
    const s = emptyFold();
    foldEvent(s, action(journal(0, 1)), 100, TICK_HZ);
    foldEvent(s, action(journal(0, 2)), 160, TICK_HZ);
    foldEvent(s, action(), 170, TICK_HZ);
    const join = foldedJoin(s, 220, TICK_HZ, []).welcome.join!;
    expect(join.scenePresentation!.actions.map((a) => a.id)).toEqual([2]);
    expect(join.scenePresentation!.actions[0]!.age).toBeCloseTo((220 - 160) / TICK_HZ, 12);
    join.scenePresentation!.actions[0]!.valves[0]![1] = 99;
    expect(s.scenePresentation!.state.actions[0]!.valves[0]![1]).toBe(0);
  });

  it("a round's start and an abandon drop it", () => {
    const s = emptyFold();
    foldEvent(s, action(journal()), 100, TICK_HZ);
    foldEvent(s, roundStart(200), 200, TICK_HZ);
    expect(foldedJoin(s, 210, TICK_HZ, []).welcome.join!.scenePresentation).toBeUndefined();
    foldEvent(s, action(journal()), 220, TICK_HZ);
    foldEvent(s, { type: 'abandoned' } as ServerEvent, 230, TICK_HZ);
    expect(foldedJoin(s, 240, TICK_HZ, []).welcome.join!.scenePresentation).toBeUndefined();
  });
});

describe("the world: a welcome's rebuild, then the live action of the same tree", () => {
  it('starts nothing twice: the tree the welcome rebuilt is the one the live action names', () => {
    const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
    const wait = (seconds: number): EffectOp => ({ op: 'wait', seconds, range: 0, frames: null });
    const program = (name: string, ops: EffectOp[]): EffectProgram => ({ name, root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 'main', activation: 1, ops }] });
    const make = () => {
      const meta = { ...bareMeta('SYN'),
        actions: [{ node: 'radio', type: 'SWITCH' as const, typeCode: 2, valve: 'radio', anims: ['radio'], team: null,
          range: 30, elevation: -1, points: 0, bitmap: 'action_helo.tif', path: 'worldmodel/radio', at: [0, 0, 0] as [number, number, number] }],
        scene: { destructibles: [], programs: [program('radio', [{ op: 'call', anim: 'flight' }, wait(1)]),
          program('flight', [{ op: 'siScript', subs: [] }, { op: 'valve', valve: 'route', operation: 0x0c, operand: 1 }, wait(5)])].map((p) => ({ program: p, search: [0] })) } };
      return new WorldState(meta, ground, groundGrid(ground));
    };
    const room = make(), page = make();
    expect(room.executeAction('radio', true)).toBe(true);
    for (let k = 0; k < 60; k++) room.step(1 / 60);
    const state = room.presentationState();
    page.hydratePresentation(state);                                   // the welcome's rebuild
    const runs = (): number => (page as unknown as { runs: unknown[] }).runs.length;
    const before = runs();
    page.hydratePresentation(state, 0);                                // the same tree's live action, arriving after
    expect(runs()).toBe(before);
    expect(page.presentationState().valves).toContainEqual(['route', 1]);
    expect(page.valve('route')).toBe(0);                               // PF.R26: the world's own untouched
  });
});

describe("the world: a rebuild seeds each tree with the valves it started from (the wire reader's F3)", () => {
  it('a change the room made between two aircraft trees reaches the later one on a rebuild, as on a live page', () => {
    const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
    const wait = (seconds: number): EffectOp => ({ op: 'wait', seconds, range: 0, frames: null });
    const program = (name: string, ops: EffectOp[]): EffectProgram => ({ name, root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 'main', activation: 1, ops }] });
    const radio = (n: number): EffectOp[] => [{ op: 'call', anim: `flight${n}` }, wait(1)];
    // Each flight steps `counter` by one at its start and holds 10 s (a command-26 tree: `actionHasFlight`).
    const flight = (n: number) => program(`flight${n}`, [{ op: 'siScript', subs: [] }, { op: 'valve', valve: 'counter', operation: 0x0c, operand: 1 }, wait(10)]);
    const make = () => {
      const actions = [1, 2].map((n) => ({ node: `radio${n}`, type: 'SWITCH' as const, typeCode: 2, valve: `radio${n}`, anims: [`radio${n}`], team: null,
        range: 30, elevation: -1, points: 0, bitmap: 'action_helo.tif', path: `worldmodel/radio${n}`, at: [0, 0, 0] as [number, number, number] }));
      const programs = [program('radio1', radio(1)), program('radio2', radio(2)), flight(1), flight(2)];
      const meta = { ...bareMeta('SYN'), actions, scene: { destructibles: [], programs: programs.map((p) => ({ program: p, search: [0] })) } };
      return new WorldState(meta, ground, groundGrid(ground));
    };
    const room = make(), page = make();
    expect(room.executeAction('radio1', true)).toBe(true);                // A: counter 0 -> 1
    for (let k = 0; k < 60; k++) room.step(1 / 60);
    room.setValve('counter', 7);                                         // a program not an aircraft's changes it
    expect(room.executeAction('radio2', true)).toBe(true);               // B starts from 7: -> 8
    for (let k = 0; k < 60; k++) room.step(1 / 60);
    expect(room.valve('counter')).toBe(8);
    page.hydratePresentation(room.presentationState());                  // a seek's rebuild of A then B
    expect(new Map(page.presentationState().valves).get('counter')).toBe(8);   // B ran on its own start, not A's evolution (2)
    expect(page.valve('counter')).toBe(0);                               // PF.R26
  });
});
