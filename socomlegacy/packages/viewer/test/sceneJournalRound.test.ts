// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { EffectOp, EffectProgram } from '@s2u/scene';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { groundGrid, packGround } from '../src/mover';
import { bareMeta, WorldState } from '../src/worldState';

/**
 * Protocol 24 (`SCENE_PRESENTATION_JOURNAL_ADAPTATION`): the journal is the round's, and its ids start at 1 in each. A page
 * that reconnects gets a NEW client on the SAME world, whose first round comes from the welcome and resets nothing
 * (`NetClient.newEpoch` runs for a later round only): the world drops the journal of another round itself.
 */
const AIRCRAFT = 'worldmodel/aircraft';
const wait = (seconds: number): EffectOp => ({ op: 'wait', seconds, range: 0, frames: null });
const program = (name: string, ops: EffectOp[]): EffectProgram => ({ name, root: 1, flags: 0xa2, nodes: ['NA', 'aircraft'], sequences: [{ name: 'main', activation: 1, ops }] });
function setup() {
  const programs = [program('radio', [{ op: 'call', anim: 'flight' }]), program('flight', [{ op: 'siScript', subs: [] }, { op: 'active', node: 1, on: true },
    { op: 'sound', sound: '~ROTOR', node: 1, volume: 1, flags: 0x282 }, wait(20),
    { op: 'sound', sound: '~ROTOR', node: 1, volume: 1, flags: 0x102 }, { op: 'active', node: 1, on: false }])];
  const meta = { ...bareMeta('SYN'), instances: [{ id: 0, path: AIRCRAFT, node: 'aircraft', modelName: 'worldmodel', root: AIRCRAFT }], instanceByPath: new Map([[AIRCRAFT, 0]]),
    initial: [{ path: AIRCRAFT, deactivate: true, saveActive: true, saveTransform: false, saveParent: false }],
    actions: [{ node: 'radio', type: 'SWITCH' as const, typeCode: 2, valve: 'radio', anims: ['radio'], team: null, range: 30, elevation: -1, points: 0, bitmap: '', path: AIRCRAFT, at: [0, 0, 0] as [number, number, number] }],
    scene: { destructibles: [], programs: programs.map((p) => ({ program: p, search: [0, 0] })) } };
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
  let drawn = true; const voices: string[] = [];
  const world = new WorldState(meta, ground, groundGrid(ground), { visible: (_p, on) => { drawn = on; }, soundSlot: (_k, verb) => { voices.push(verb); } });
  world.applyInitial();
  return { world, drawn: () => drawn, voices, step: (s: number) => { for (let i = 0; i < Math.round(s * 60); i++) world.step(1 / 60); } };
}
const walk = (): NetWalk => ({ setNetTap() {}, respawn: () => true, nudge: () => undefined, setLocked() {}, setDead() {} });
function connect(world: WorldState | null, epoch: number) {
  const s = { binaryType: 'blob', readyState: 1, send() {}, close() {}, onopen: null, onclose: null, onmessage: null as WebSocketLike['onmessage'], onerror: null };
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => s as unknown as WebSocketLike, ...(world ? { world: () => world } : {}) }, walk());
  s.onmessage?.({ data: JSON.stringify({ type: 'welcome', id: 3, version: 24, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch, env: { revision: 0, epoch, states: [] } } as unknown as ServerEvent) });
  return client;
}
/** The room's first strike of a round, `age` seconds in. */
const strike = (age = 0) => { const room = setup(); room.world.executeAction('radio', true); room.step(age); return room.world.presentationState(); };

describe('a reconnect across a round (the journal of another round is dropped)', () => {
  it("the old round's flight ends with its voice, and the new round's first strike (id 1 again) is drawn", () => {
    const page = setup();
    connect(page.world, 1);
    page.world.hydratePresentation(strike(), 0);
    page.step(2);
    expect(page.drawn()).toBe(true);
    connect(page.world, 2);                                              // the round went over while the page was away
    expect(page.world.running('flight')).toBe(false);
    expect(page.drawn()).toBe(false);
    expect(page.voices).toEqual(['start', 'stop']);
    expect(page.world.presentationState().actions).toEqual([]);
    page.world.hydratePresentation(strike(), 0);
    expect(page.world.running('flight')).toBe(true);
    expect(page.drawn()).toBe(true);
  });

  it('a reconnect within the round keeps the flight it was drawing', () => {
    const page = setup();
    connect(page.world, 1);
    page.world.hydratePresentation(strike(), 0);
    page.step(2);
    connect(page.world, 1);
    expect(page.world.running('flight')).toBe(true);
    expect(page.drawn()).toBe(true);
    page.world.hydratePresentation(strike(), 0);                         // the same tree told again starts nothing
    expect(page.voices).toEqual(['start']);
  });

  it("a room that opened again (an earlier round's number), and a client handed the world later, drop it too", () => {
    const page = setup();
    connect(page.world, 5);
    page.world.hydratePresentation(strike(), 0);
    connect(page.world, 0);
    expect(page.world.running('flight')).toBe(false);
    page.world.hydratePresentation(strike(), 0);
    expect(page.world.running('flight')).toBe(true);
    connect(null, 1).setWorld(() => page.world);
    expect(page.world.running('flight')).toBe(false);
  });

  it('the second reader, finding 1: a page that slept through the strike\'s end draws no aircraft in the next round', () => {
    const page = setup();
    const client = connect(page.world, 1);
    page.world.hydratePresentation(strike(), 0);
    page.step(2);
    expect(page.drawn()).toBe(true);
    // No frame since (a hidden tab): the page's tree still stands, the room's flag is off, and the next round comes.
    expect(page.world.isActive(AIRCRAFT)).toBe(false);
    client.newEpoch(2);
    expect(page.world.running('flight')).toBe(false);
    expect(page.drawn()).toBe(false);
    page.world.hydratePresentation(strike(), 0);                         // the new round's own strike is drawn as ever
    expect(page.drawn()).toBe(true);
  });

  it("a round's start on the same socket: the reset, then the new round's strike; a later reconnect in it keeps it", () => {
    const page = setup();
    connect(page.world, 1).newEpoch(2);
    page.world.hydratePresentation(strike(), 0);
    connect(page.world, 2);
    expect(page.world.running('flight')).toBe(true);
  });
});
