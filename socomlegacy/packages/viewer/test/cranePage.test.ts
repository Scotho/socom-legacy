// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CranePage } from '../src/cranePage';
import { chainReactionCraneSpecs } from '../src/cranes';

/**
 * LATER 2025 (2) / 895 (the crane-sound read s4 items 3 and 4): Chain Reaction's hooks on the page hand the page's world
 * what MP81's `sound_hook_N` reads. (3) `hookN_moving`: `callbeast` writes it 1 at the set's start and `crane_onoff_N`
 * writes it 0 / 1 with the pause / resume (MZANIM.ZAR, the read s1); a presentation run writes no valve (PF.R26), so the
 * page copies its hooks' state beside `crane_vN` -- the name off the disc (`readCranes`; the table's here). (4) The hook's
 * live origin: `FUN_00310980` (D:L212139-212148) carries the SOUND's place through the hook node's matrix as it stands,
 * so the page hands each hook's translation to the world (`nodeMoved`) -- the hook's (`translate_hook_N` writes `hookN`),
 * not the swing's (`swingplate`, its child, is not the sound's node).
 */
describe("the crane page hands the world `hookN_moving` and the hook's translation", () => {
  function page(): {
    cranes: CranePage;
    valves: Map<string, number>;
    moved: { path: string; z: number }[];
    spun: string[];
  } {
    const valves = new Map<string, number>(), moved: { path: string; z: number }[] = [], spun: string[] = [];
    const cranes = new CranePage({
      move: () => {},
      spin: (path) => { spun.push(path); },
      active: () => {},
      net: () => null,
      valve: (name, v) => { valves.set(name, v); },
      nodeMoved: (path, delta) => { moved.push({ path, z: delta[14]! }); },
    });
    cranes.setMap(chainReactionCraneSpecs(), undefined);
    return { cranes, valves, moved, spun };
  }

  it('writes `hookN_moving` beside `crane_vN` each frame: 1 while the hook moves, 0 while it is paused', () => {
    const { cranes, valves } = page();
    cranes.frame(1 / 60);
    expect(Object.fromEntries(valves)).toEqual({
      crane_v1: 0, crane_v2: 0, crane_v3: 0, hook1_moving: 1, hook2_moving: 1, hook3_moving: 1,
    });
    expect(cranes.toggleLocal('crane_v2')).toBe(true);               // the lever: the pause branch
    cranes.frame(1 / 60);
    expect(valves.get('crane_v2')).toBe(1);
    expect(valves.get('hook2_moving')).toBe(0);
    expect(valves.get('hook1_moving')).toBe(1);
    cranes.toggleLocal('crane_v2');                                   // the resume branch
    cranes.frame(1 / 60);
    expect(valves.get('hook2_moving')).toBe(1);
  });

  it("hands the world each hook's own translation (`nodeMoved` at the hook's path), not the swing's", () => {
    const { cranes, moved, spun } = page();
    moved.length = 0;
    for (let i = 0; i < 60 * 3; i++) cranes.frame(1 / 60);          // 3 s into the 15 s leg
    const hook1 = moved.filter((m) => m.path === 'worldmodel/hook1');
    expect(hook1.length).toBeGreaterThan(0);
    expect(hook1.at(-1)!.z).toBeCloseTo(230 * 3 / 15, 3);             // hook1's +230 along Z over 15 s (research 176 s9.2)
    expect(moved.every((m) => /^worldmodel\/hook[123]$/.test(m.path))).toBe(true);
    expect(spun.length).toBeGreaterThan(0);
    expect(moved.some((m) => m.path.includes('swingplate'))).toBe(false);
  });
});
