import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { simSkeletonsFromBytes } from '../src/simMap';
import { Animator, type AnimEvent, type MoverSnapshot, type TraversalPose } from '../src/animator';
import { deathPose } from '../src/motionPose';
import { CALLBACK_DRAWN_READING } from '../src/clipEffects';

/**
 * Codex C93 on PR 1103 (2026-12-14; research 91 section 23.2): the timing of a death clip's callbacks on its FIRST key.
 *
 * The original crosses a clip's callbacks from the phase before the tick's advance to the phase after it:
 * `FUN_0057a330` keeps the top play's phase before (D:L438871), advances it (`FUN_0028c4f0`, D:L438901), reads it after
 * (D:L438995) and hands both to `FUN_0028c9e0` (D:L439009), whose test `FUN_0028c7c0` is inclusive at both ends
 * (D:L134339-134343). A death clip pushed at the kill starts at its start, so its first tick crosses phase 0:
 * `death_stand_chest01`'s `vomit_blood` (at 0) is rolled at the death.
 *
 * The page poses a death by its clock: its first key is already a step in (the page's own: the wall clock since the kill,
 * `NetPage`; another's: `deadFor` stepped before the pose, `RemotePlayers.frame`). The animator took a new move's first
 * key as both ends of its crossing (`traversalStep`), so phase 0 was never crossed. A death the page heard live
 * (`deathPose(..., live)`) now crosses from its start on its first key; a corpse first seen dead (a late joiner, a
 * kept death) still crosses nothing behind its first key.
 */

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(MP2 && PACK && READERC);
const REST: MoverSnapshot = {
  vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: false, landing: null, jumps: 0, stance: 'stand',
  ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null,
};
const NAMES = ['death_stand_head02', 'death_stand_chest01'];

/** The page's own body's death: a NetPage on stand-ins, its own kill heard, the pose it hands the walk. */
/**
 * The page's document as NetPage reads it (`displayIdle`: `document.hidden`, its `visibilitychange`), set for one kill;
 * `hide` turns the page hidden or shown and tells its listeners, as a browser does.
 */
function fakeDocument(hidden: boolean): { hide(on: boolean): void; restore(): void } {
  const g = globalThis as { document?: unknown };
  const was = g.document, listeners: (() => void)[] = [];
  const doc = { hidden, addEventListener: (_t: string, l: () => void) => { listeners.push(l); }, removeEventListener: () => undefined };
  g.document = doc;
  return {
    hide: (on) => { doc.hidden = on; for (const l of listeners) l(); },
    restore: () => { g.document = was; },
  };
}

function ownKill(clip: string): { pose: () => TraversalPose | null } {
  let socket: WebSocketLike | null = null;
  let pose: (() => TraversalPose | null) | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: (p: (() => TraversalPose | null) | null) => { pose = p; }, setDeathKiller: () => undefined,
    setMode: () => true, mode: () => 'walk', feet: () => [1, 2, 3],
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined,
    setType: () => undefined, playerType: () => 0, feet: () => null,
  } as unknown as RemotePlayers;
  // Read at each call: the clips the walk's play holds (the fixtures' pack and table).
  const played = HAVE ? { clips: clipsFromPack(PACK!, NAMES), table: [...motionTableFromArchive(READERC!)!] } : null;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => played, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => {
      socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike;
      return socket;
    },
  };
  new NetPage(deps, 'ws://test/ws', 'MP2', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  server({
    type: 'welcome', id: 1, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [{ id: 2, name: 'Other', team: 'terrorist', char: 3 }], rules: 'classic', round: 1, rounds: 11, ghost: false,
  } as unknown as ServerEvent);
  server({ type: 'kill', killer: 2, victim: 1, weapon: 'M4A1 SD', how: 'weapon', clip, cause: 5 } as ServerEvent);
  expect(pose, 'the own kill hands the walk its death pose').not.toBeNull();
  return { pose: pose! };
}

afterEach(() => { vi.restoreAllMocks(); });

describe.skipIf(!HAVE)(`a death's first key a step in: a live death crosses its start, a corpse first seen dead does not${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  // BL-7: read at a case's first call, never at collection.
  let clipsRead: ReturnType<typeof clipsFromPack> | null = null, tableRead: ReturnType<typeof motionTableFromArchive> = null;
  const clips = (): ReturnType<typeof clipsFromPack> => (clipsRead ??= clipsFromPack(PACK!, NAMES));
  const table = (): ReturnType<typeof motionTableFromArchive> => (tableRead ??= motionTableFromArchive(READERC!));
  /** The drawn blood callbacks the page's animator crosses on `keys`, each key a `dt` step, with the key's index. */
  const crossed = (keys: readonly (TraversalPose | null)[], dt: number): { name: string; at: number }[] => {
    const sk = simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!.skeleton;
    const anim = new Animator(sk, clips(), table());
    const got: { name: string; at: number }[] = [];
    let i = 0;
    anim.onEvent((e: AnimEvent) => { if (e.kind === 'callback' && CALLBACK_DRAWN_READING.has(e.name)) got.push({ name: e.name, at: i }); });
    for (; i < keys.length; i++) anim.step(dt, { ...REST, traversal: keys[i]! });
    return got;
  };
  const keysFrom = (clip: string, first: number, dt: number, live: boolean): (TraversalPose | null)[] => {
    const playClips = { clips: clips(), table: [...table()!] };
    return Array.from({ length: 90 }, (_, k) => deathPose(clip, first + k * dt, playClips, live));
  };

  it('a live death whose first key is already 1/60, 1/30 or 0.05 s in crosses vomit_blood once, on that first key', () => {
    for (const first of [1 / 60, 1 / 30, 0.05]) {
      expect(crossed(keysFrom('death_stand_chest01', first, 1 / 30, true), 1 / 30), `first key at ${first}`).toEqual([{ name: 'vomit_blood', at: 0 }]);
    }
    expect(crossed(keysFrom('death_stand_head02', 1 / 30, 1 / 30, true), 1 / 30).map((g) => g.name)).toEqual(['knife_blood_squirt']);
  });

  it('a corpse first seen dead at the same keys (a late joiner\'s, a kept death: not live) crosses nothing behind its first key', () => {
    expect(crossed(keysFrom('death_stand_chest01', 1 / 30, 1 / 30, false), 1 / 30)).toEqual([]);
    expect(crossed(keysFrom('death_stand_head02', 1.5, 1 / 30, false), 1 / 30)).toEqual([]);
  });

  /** Every callback (sounds too) an animator crosses on `keys`, with the key's index. */
  const every = (anim: Animator, keys: readonly (TraversalPose | null)[], dt: number, offset = 0): { name: string; at: number }[] => {
    const got: { name: string; at: number }[] = [];
    let i = 0;
    const off = anim.onEvent((e: AnimEvent) => { if (e.kind === 'callback') got.push({ name: e.name, at: offset + i }); });
    for (; i < keys.length; i++) anim.step(dt, { ...REST, traversal: keys[i]! });
    off();
    return got;
  };
  const animator = (): Animator => new Animator(simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!.skeleton, clips(), table());

  /**
   * The hub review of 6bb85cf4fe and its delta on fe2b66d431 (the coordinator's ruling, 2026-12-15): the original never
   * drops a pushed death clip's phase-0 callback -- the new play is held one advance (`FUN_0028dc90` D:L135209-135212,
   * consumed by `FUN_0028c4f0` D:L134241 / D:L134257) and its first ADVANCING tick crosses from 0 by that tick's dt
   * (`FUN_0057a330` D:L438871-439009), measured with no upper clamp (RCNT0, D:L304762-304764; stored as given,
   * `FUN_00551ec0` D:L418488): a long first frame fires every callback up to it, late. So the page's own first step of a
   * death it saw begin crosses from phase 0 however late it comes. The one exception (OWN_DEATH_HIDDEN_ADAPTATION, a
   * browser adaptation): the page drew nothing (`NetPage.displayIdle`: the tab hidden) between the kill and that first
   * step -- then nothing behind the first key, as a joiner's corpse.
   */
  it('the own first frame late on a visible page (0.09, 0.11, 0.15, 0.25 s after the kill): vomit_blood rolled each time; the head squirt once', () => {
    for (const late of [0.09, 0.11, 0.15, 0.25]) {
      for (const [clip, want] of [['death_stand_chest01', 'vomit_blood'], ['death_stand_head02', 'knife_blood_squirt']] as const) {
        let now = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        const { pose } = ownKill(clip);
        const keys: (TraversalPose | null)[] = [];
        for (let k = 0; k < 40; k++) { now += k === 0 ? late * 1000 : 1000 / 30; keys.push(pose()); }
        const drawn = every(animator(), keys, 1 / 30).filter((g) => CALLBACK_DRAWN_READING.has(g.name));
        expect(drawn.map((g) => g.name), `${clip} first at ${late} s`).toEqual([want]);
        vi.restoreAllMocks();
      }
    }
  });

  it('the own kill heard in a hidden tab, its first frame 20 s later on return: no callback at all (no blood, no sound), the corpse settled on its last key', () => {
    for (const clip of ['death_stand_head02', 'death_stand_chest01']) {
      let now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const page = fakeDocument(true);
      try {
        const { pose } = ownKill(clip);
        now += 20_000;
        page.hide(false);
        const keys: (TraversalPose | null)[] = [];
        for (let k = 0; k < 30; k++) { if (k > 0) now += 1000 / 30; keys.push(pose()); }
        const n = clips().find((c) => c.name === clip)!.frameCount;
        expect(keys[0]!.frame, `${clip}: the corpse's last key`).toBeCloseTo(n - 1, 6);
        expect(every(animator(), keys, 1 / 30), clip).toEqual([]);
      } finally { page.restore(); vi.restoreAllMocks(); }
    }
  });

  it('the page hidden 0.3 s after a kill it saw, before the death\'s first frame: nothing behind that first key -- a corpse drawn 0.3 s into its clip', () => {
    for (const clip of ['death_stand_chest01', 'death_stand_head02']) {
      let now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const page = fakeDocument(false);
      try {
        const { pose } = ownKill(clip);
        page.hide(true);
        now += 300;
        page.hide(false);
        const keys: (TraversalPose | null)[] = [];
        for (let k = 0; k < 40; k++) { if (k > 0) now += 1000 / 30; keys.push(pose()); }
        const mid = deathPose(clip, 0.3, { clips: clips(), table: [...table()!] })!.frame;
        expect(keys[0]!.frame, `${clip}: 0.3 s into its clip`).toBeCloseTo(mid, 6);
        const drawn = every(animator(), keys, 1 / 30).filter((g) => CALLBACK_DRAWN_READING.has(g.name));
        // chest01's vomit_blood (at 0) is behind the first key: none; head02's squirt (about 0.37 s) is ahead: once.
        expect(drawn.map((g) => g.name), clip).toEqual(clip === 'death_stand_chest01' ? [] : ['knife_blood_squirt']);
      } finally { page.restore(); vi.restoreAllMocks(); }
    }
  });

  it('the own animator rebuilt mid-death at its second key (Play.rebuild) rolls nothing again: the death\'s token is taken once', () => {
    for (const [clip, want] of [['death_stand_chest01', 'vomit_blood'], ['death_stand_head02', 'knife_blood_squirt']] as const) {
      let now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      const { pose } = ownKill(clip);
      const keys: (TraversalPose | null)[] = [];
      for (let k = 0; k < 40; k++) { now += k === 0 ? 40 : 1000 / 30; keys.push(pose()); }
      const first = every(animator(), keys.slice(0, 1), 1 / 30).filter((g) => CALLBACK_DRAWN_READING.has(g.name));
      const again = every(animator(), keys.slice(1), 1 / 30, 1).filter((g) => CALLBACK_DRAWN_READING.has(g.name));
      expect([...first, ...again].map((g) => g.name), `${clip}: once across the two animators`).toEqual([want]);
      vi.restoreAllMocks();
    }
  });

  it('the page\'s own live death (NetPage\'s kill): its first sample 40 ms after the kill crosses vomit_blood on it (the local path)', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { pose } = ownKill('death_stand_chest01');
    const keys: (TraversalPose | null)[] = [];
    for (let k = 0; k < 60; k++) { now += k === 0 ? 40 : 1000 / 30; keys.push(pose()); }
    expect(keys[0]!.frame).toBeGreaterThan(0);                    // a step in: the wall clock since the kill
    expect(crossed(keys, 1 / 30)).toEqual([{ name: 'vomit_blood', at: 0 }]);
  });
});
