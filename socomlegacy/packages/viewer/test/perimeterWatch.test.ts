// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { EffectProgram } from '@s2u/scene';
import { SNAPSHOT_HZ, TICK_HZ, type Team } from '../src/net/protocol';
import { PerimeterWatch, type PerimeterWatchDeps } from '../src/perimeterWatch';
import type { SceneProgram } from '../src/sceneHealth';

/**
 * LITE-BREACH (LATER 2790, research 174 s10.14): the PERIMETER BREACHED watcher moved unchanged out of `../src/netPage`
 * into `../src/perimeterWatch`, held here alone -- the valves off the page's world (`PERIMETER_VALVE_NODES_READING`),
 * their snapshot ticks (`PERIMETER_TICK_QUANTUM_READING`), the decision clock, a welcome's hold, the held score, a lobby
 * adoption, the frame's poll. The page's own path is `netPagePerimeter.test.ts`'s, unchanged.
 */

/** `destroy_accessN` as MP61's disc decodes it (`netPagePerimeter.test.ts`): IF the context valve == 0, CALL access_destroy, the valve = 1. */
const destroyAccess = (n: number): SceneProgram => ({
  search: [0, 0, 0, 0, 0],
  program: {
    name: `destroy_access${n}`, root: 1, nodes: ['NA', `access${n}`, 'good_parts', 'di_good', 'whats_left'],
    sequences: [
      { name: 'NA', activation: 1, ops: [
        { op: 'if', conditions: [{ kind: 'valve', valve: 'NA', operation: 2, operand: 0, context: true }] },
        { op: 'callSequence', sequence: 'access_destroy' },
        { op: 'valve', valve: 'NA', operation: 11, operand: 1, context: true },
        { op: 'endif' },
      ] },
      { name: 'access_destroy', activation: 2, ops: [
        { op: 'active', node: 2, on: false }, { op: 'active', node: 3, on: false }, { op: 'active', node: 4, on: true },
      ] },
    ],
  } as unknown as EffectProgram,
});
const PATHS = [1, 2].flatMap((n) => [`worldmodel/access${n}`, `worldmodel/access${n}/good_parts`, `worldmodel/access${n}/good_parts/di_good`, `worldmodel/access${n}/whats_left`]);

/** A page world: two barriers' nodes, their actions, a `changed` hook a change runs (as the client's snapshot lays it). */
function world() {
  const instances = PATHS.map((path, i) => ({ id: i, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  const whole = () => new Map(PATHS.map((p) => [p, !p.endsWith('whats_left')]));
  let on = whole();
  const hooks = new Set<{ changed?(): void }>();
  const changed = () => { for (const h of [...hooks]) h.changed?.(); };
  return {
    meta: { instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])),
      actions: [1, 2].map((n) => ({ valve: `set_access${n}`, anims: [`destroy_access${n}`], path: `worldmodel/access${n}/access_action${n}` })) },
    program: (name: string) => [destroyAccess(1), destroyAccess(2)].find((p) => p.program.name === name),
    isActive: (path: string) => ![...on].some(([p, a]) => !a && (path === p || path.startsWith(`${p}/`))),
    on: (h: { changed?(): void }) => { hooks.add(h); return () => { hooks.delete(h); }; },
    hooks: () => hooks.size,
    breach: (n: number) => { on.set(`worldmodel/access${n}/good_parts`, false); on.set(`worldmodel/access${n}/good_parts/di_good`, false); on.set(`worldmodel/access${n}/whats_left`, true); changed(); },
    reset: () => { on = whole(); changed(); },
  };
}

function rig(o: { team?: Team | null; missionSilent?: () => boolean } = {}) {
  const w = world(), state = { heard: null as number | null, adopting: false };
  const calls: [string, number | undefined][] = [], holds: unknown[] = [], lines: string[] = [];
  let welcomes = 0, clock: ((what: 'bomb' | 'decision') => number | null) | null = null;
  const roundAudio: ReturnType<PerimeterWatchDeps['roundAudio']> = {
    perimeter: (valve, post, tick) => { calls.push([valve, tick]); post?.('PERIMETER BREACHED', 0.7); },
    perimeterWelcome: () => { welcomes++; },
    setPerimeterClock: (c) => { clock = c; },
    perimeterHold: (r) => { holds.push(r); },
  };
  const watch = new PerimeterWatch({
    client: () => ({ heardTick: () => state.heard }), world: () => w as never, roundAudio: () => roundAudio,
    post: (text) => { lines.push(text); }, localTeam: () => (o.team === undefined ? 'seal' : o.team), adopting: () => state.adopting,
    ...(o.missionSilent ? { missionSilent: o.missionSilent } : {}),
  });
  return { w, state, calls, holds, lines, watch, welcomes: () => welcomes, clock: (what: 'bomb' | 'decision') => clock?.(what) };
}

const STEP = Math.round(TICK_HZ / SNAPSHOT_HZ);

describe('PerimeterWatch: the PERIMETER BREACHED watcher both pages mount (LITE-BREACH)', () => {
  it('a welcome lays the world silently; a barrier the world then takes is handed to the round audio once, at its snapshot\'s tick, its line posted', () => {
    const r = rig();
    r.watch.bind();
    expect(r.w.hooks()).toBe(1);
    r.state.heard = 100; r.watch.welcome({ tick: 100 });
    expect(r.welcomes()).toBe(1);
    r.watch.frame();
    expect(r.calls).toEqual([]);
    r.state.heard = 106; r.w.breach(1);                              // laid by the snapshot of tick 106
    r.state.heard = 112;
    r.watch.frame(); r.watch.frame();
    expect(r.calls).toEqual([['set_access1', 106]]);
    expect(r.lines).toEqual(['PERIMETER BREACHED']);
  });

  it('a joiner\'s first world gives none (PERIMETER_JOINER_PLACEHOLDER); a round\'s start reopens every valve', () => {
    const r = rig();
    r.w.breach(1);                                                   // down before the welcome
    r.watch.bind(); r.state.heard = 300; r.watch.welcome({ tick: 300 });
    r.watch.frame();
    expect(r.calls).toEqual([]);
    r.watch.roundStart(); r.state.heard = 360; r.w.reset();          // the round's reset: access1 whole again
    r.state.heard = 420; r.w.breach(1);
    r.watch.frame();
    expect(r.calls).toEqual([['set_access1', 420]]);
  });

  it('OT.R282: in an owner\'s respawn room no breach is handed on, though the page heard no round start (a joiner, a rejoin); nor one kept for later', () => {
    let silent = true;
    const r = rig({ missionSilent: () => silent });
    r.watch.bind(); r.state.heard = 100; r.watch.welcome({ tick: 100 });
    r.state.heard = 106; r.w.breach(1);
    r.watch.frame();
    expect([r.calls, r.lines]).toEqual([[], []]);
    r.watch.welcome({ tick: 120 }); r.state.heard = 126; r.w.breach(2);
    r.watch.frame();
    expect([r.calls, r.lines]).toEqual([[], []]);
    silent = false;                                                  // the next room's rules are classic: nothing old comes
    r.watch.frame();
    expect(r.calls).toEqual([]);
  });

  it('the decision clock: the snapshot after the newest in hand; with none since the welcome, the first snapshot past its tick', () => {
    const r = rig();
    r.watch.bind(); r.watch.welcome({ tick: 101 });
    expect(r.clock('decision')).toBe((Math.floor(101 / STEP) + 1) * STEP);
    r.state.heard = 120;
    expect(r.clock('decision')).toBe(120 + STEP);
  });

  it('a welcome into a detonated hold hands its result and tick; a defuse hold awaits the held score', () => {
    const r = rig();
    r.watch.bind();
    r.watch.hold({ objective: { state: 5, plantingTeam: 'seal', detonateTick: 900 } });
    r.watch.hold({ objective: { state: 4, plantingTeam: 'terrorist', detonateTick: 1800 } });
    r.watch.score({ timeLeft: 10, clockHeld: true });
    r.watch.score({ timeLeft: 9, clockHeld: true });                 // taken once
    expect(r.holds).toEqual([
      { kind: 'detonated', owner: 'seal', team: 'seal', tick: 900 },
      { kind: 'defused', owner: 'seal', team: 'seal', tick: null },
      { kind: 'defused', owner: 'seal', team: 'seal', tick: 1800 - 10 * TICK_HZ },
    ]);
  });

  it('a lobby adoption is the join: its decisions before the page came up, a kept detonation by its own tick, the world as adopted silent', () => {
    const r = rig();
    r.watch.bind(); r.state.heard = 500; r.watch.welcome({ tick: 500 });
    r.watch.adoptStart(); r.state.adopting = true;
    r.watch.heard();                                                 // a kept event: the adoption's replay stays open
    expect(r.clock('decision')).toBe(-Infinity);
    r.watch.adoptBomb({ state: 5, plantingTeam: 'seal', detonateTick: 700 });
    expect(r.clock('bomb')).toBe(700);
    r.state.heard = 520; r.w.breach(2);                              // fell during the load
    r.state.adopting = false; r.watch.adoptEnd();
    r.watch.frame();
    expect(r.calls).toEqual([]);
    expect(r.clock('decision')).toBe(520 + STEP);                    // the frame ended the adoption
  });

  it('unhooked, a change is not noted; the next frame binds again and finds it with no tick', () => {
    const r = rig();
    r.watch.bind(); r.watch.welcome({ tick: 0 });
    r.watch.unhook();
    expect(r.w.hooks()).toBe(0);
    r.state.heard = 30; r.w.breach(2);
    r.watch.frame();
    expect(r.calls).toEqual([['set_access2', undefined]]);
    expect(r.w.hooks()).toBe(1);
  });
});
