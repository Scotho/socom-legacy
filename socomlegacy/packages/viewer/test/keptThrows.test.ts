// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AN_M8, buildGrid, CLAYMORE, GAME_FRAME_DT, M67, type Grid, type GridParams, type ThrowableRecord, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import { KEPT_STATE_EVENTS } from '../src/grenadeCore';
import { replayKeptEvents } from '../src/net/keptEvents';
import type { PlaySnapshot } from '../src/walk';

/**
 * Codex C85b (c), the coordinator's word on R2749's limit of the fold: a throw the room made before this page joined (a kept
 * `grenade` event) is stepped to its TRUE age inside the kept replay, through the same stepping a live copy takes, and
 * presents NOTHING (F4: placed at the first step after the replay, `settleKept`, by the room's own kept reports of it when
 * there are any): the core's one dispatch delivers no remote event then (`GrenadeCore.emit`, `KEPT_STATE_EVENTS`), and its
 * direct sites (the effect run, the burst and glow, the smoke's puffs at the burst, the scorch) ask one predicate
 * (`presenting`). A kept frag past its fuse is gone; a kept smoke's cloud is laid by the welcome's own call (`laySmoke`) at
 * its true age; past its removal, nothing. A live throw is untouched.
 */

const snap = (): PlaySnapshot => ({ feet: [2000, 50, 2000], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as PlaySnapshot);
const floor = (): Grid => {
  const f: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [f], [{ modelName: 'worldmodel', path: 'worldmodel/f0', first: 0, count: 1 }]);
};
const FROM: [number, number, number] = [0, 60, 0], VEL: [number, number, number] = [60, 20, 0];

/** Every event name the core can emit, sorted: the core's own listeners object is the list, so a new name fails here until sorted. */
const SORTED: Record<string, 'state' | 'presentation'> = {
  equip: 'state', throwStart: 'state', place: 'state', throw: 'state', cut: 'state', mountTaken: 'state', mountHandedBack: 'state', refuse: 'state', detonate: 'state',
  remoteRelease: 'presentation', remoteLaunch: 'presentation', rocketPast: 'presentation', bounce: 'presentation', explode: 'presentation',
};

function thrower(effects = false) {
  const grid = floor();
  const g = new GrenadeThrower({ grid: () => grid, snapshot: snap, view: () => 'third', actors: () => [], online: () => true });
  g.setRecords([M67, AN_M8]);
  const heard: string[] = [], ran: string[] = [];
  const names = Object.keys((g as unknown as { listeners: Record<string, unknown[]> }).listeners);
  for (const n of names) (g as unknown as { on(n: string, f: () => void): void }).on(n, () => { heard.push(n); });
  if (effects) g.setEffectPlayer((anim) => { ran.push(anim); return true; });
  const run = (seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) g.update(1 / 60); };
  return { g, heard, ran, names, run };
}
/** The kept door: `ageTicks` the throw's age at the adoption, launched inside a kept replay as `NetPage.replayKept` does. */
const keptLaunch = (g: GrenadeThrower, kind: string, ageTicks: number, pid: number): void => {
  replayKeptEvents([{ type: 'grenade' }], () => { g.launchRemote(kind, FROM, VEL, 2, { pid }, ageTicks); });
};

describe('the core\'s one dispatch, sorted: every event name state or presentation', () => {
  it('the names are the sorted list, and the allow-list is its state half', () => {
    const { names } = thrower();
    expect([...names].sort()).toEqual(Object.keys(SORTED).sort());
    expect([...KEPT_STATE_EVENTS].sort()).toEqual(Object.entries(SORTED).filter(([, k]) => k === 'state').map(([n]) => n).sort());
  });
});

describe('a kept throw, stepped to its true age inside the kept replay: nothing presented', () => {
  it('a frag thrown 10 s before: no event delivered, no effect run, nothing left', () => {
    const t = thrower(true);
    keptLaunch(t.g, 'M67', 600, 1);
    expect(t.heard).toEqual([]);
    expect(t.ran).toEqual([]);
    expect(t.g.stats().live).toEqual([]);
    t.run(5);
    expect(t.heard).toEqual([]);
  });

  it('a smoke thrown 12 s before: no event delivered; the effect sink sees the stream alone (smoke_stream), as a welcome lays it', () => {
    const t = thrower(true);
    keptLaunch(t.g, 'AN-M8', 720, 2);
    // F4: a kept copy waits for the room's own kept reports and is placed at the first step after the replay (`settleKept`).
    expect(t.ran).toEqual([]);
    const live = t.g.stats().live;
    expect(t.heard).toEqual([]);
    expect(t.ran).toEqual(['smoke_stream']);
    expect(live.map((l) => [l.pid, l.state])).toEqual([[2, 'detonated']]);
  });

  it('the kept smoke\'s cloud is the welcome\'s: the same place, age and end as a page hydrated from the room\'s copy at that moment', () => {
    // The room's copy: launched live and flown 12 s (the same stepping; the shared scene code steps the room's).
    const room = thrower();
    room.g.launchRemote('AN-M8', FROM, VEL, 2, { pid: 3 });
    room.run(12);
    const r = room.g.stats().live.find((l) => l.pid === 3)!;
    expect(r.state).toBe('detonated');
    // Y: welcomed with the room's copy in its join state.
    const y = thrower();
    y.g.launchRemote('AN-M8', r.pos as [number, number, number], r.vel as [number, number, number], 2, { pid: 3, state: 'detonated', age: r.age, fuse: r.fuse, removal: r.removal, bounces: r.bounces } as never);
    // X: adopted, the kept throw stepped to the same age.
    const x = thrower();
    keptLaunch(x.g, 'AN-M8', 720, 3);
    const xs = x.g.stats().smokes, ys = y.g.stats().smokes;
    expect(xs).toHaveLength(1);
    expect(ys).toHaveLength(1);
    // Tolerance 0.01 u on the place: the same stepping on the same world gives the same point bar float rounding.
    for (let i = 0; i < 3; i++) expect(Math.abs(xs[0]!.pos[i]! - ys[0]!.pos[i]!)).toBeLessThan(0.01);
    // Age and end within one game frame: the kept stepping counts whole frames of the throw's age, the room's flight its ticks.
    expect(Math.abs(xs[0]!.age - ys[0]!.age)).toBeLessThanOrEqual(GAME_FRAME_DT + 1e-6);
    expect(Math.abs(xs[0]!.until - ys[0]!.until)).toBeLessThanOrEqual(GAME_FRAME_DT + 1e-6);
  });

  it('F4: a kept smoke and the room\'s kept burst report: canister and cloud at the room\'s burst point at their true age, not stepped (no bounce on the way)', () => {
    const t = thrower();                                         // no effects player: the cloud is the placeholder puffs, readable
    replayKeptEvents([{ type: 'grenade' }, { type: 'projectile' }], (ev) => {
      if (ev.type === 'grenade') t.g.launchRemote('AN-M8', FROM, VEL, 2, { pid: 7 }, 720);
      else t.g.correct({ pid: 7, frame: 90, pos: [300, 50, 0], velocity: [0, 0, 0], state: 'detonated' });
    });
    const st = t.g.stats(), frames = Math.round(720 / 60 / GAME_FRAME_DT);
    expect(st.live.map((l) => [l.pid, l.state, l.pos])).toEqual([[7, 'detonated', [300, 50, 0]]]);
    expect(st.smokes.map((m) => m.pos)).toEqual([[300, 50, 0]]);
    expect(st.smokes[0]!.age).toBeCloseTo((frames - 90) * GAME_FRAME_DT, 6);
    // HS-049: the removal's timer does not count the two frames the burst stands (r0004 D4:L345899-345913, L345937).
    expect(st.smokes[0]!.until).toBeCloseTo((frames - 90) * GAME_FRAME_DT + AN_M8.removal - (frames - 2) * GAME_FRAME_DT, 6);
    expect(st.bounces).toEqual([]);
    expect(t.heard).toEqual([]);
  });

  for (const read of ['stats', 'update'] as const) {
    it(`M7 (the third read of 5fd582fc6d): a ${read}() inside the kept replay settles nothing -- the room's later kept burst report still places the cloud`, () => {
      const t = thrower();
      replayKeptEvents([{ type: 'grenade' }, { type: 'projectile' }], (ev) => {
        if (ev.type === 'grenade') { t.g.launchRemote('AN-M8', FROM, VEL, 2, { pid: 8 }, 720); if (read === 'stats') t.g.stats(); else t.g.update(2 * GAME_FRAME_DT); }   // a step that runs game frames (the second reader's note: 0 could not show M7; line 10535's LATER: 1/60 s ran none)
        else t.g.correct({ pid: 8, frame: 90, pos: [300, 50, 0], velocity: [0, 0, 0], state: 'detonated' });
      });
      const st = t.g.stats();
      expect(st.smokes.map((m) => m.pos.map((v) => Math.round(v)))).toEqual([[300, 50, 0]]);
      expect(st.live.map((l) => [l.pid, l.state, l.pos.map((v) => Math.round(v))])).toEqual([[8, 'detonated', [300, 50, 0]]]);
      expect(t.heard).toEqual([]);
    });
  }

  it('an absurd age: stepped no further than the record\'s removal, and nothing laid', () => {
    const t = thrower(true);
    keptLaunch(t.g, 'AN-M8', 1e9, 4);
    expect(t.g.stats().live).toEqual([]);
    expect(t.g.stats().smokes).toEqual([]);
    expect(t.ran).toEqual([]);
  });
});

describe('a live throw after the replay: as before', () => {
  it('the live catch-up\'s cap is unchanged: a live smoke at an absurd age is flown 300 frames, still pouring', () => {
    const t = thrower();
    t.g.launchRemote('AN-M8', FROM, VEL, 2, { pid: 5 }, 1e9);
    expect(t.g.stats().live.map((l) => [l.pid, l.state])).toEqual([[5, 'detonated']]);
  });

  it('a live frag presents: its release, its bounce and its explosion delivered, its effect run', () => {
    const t = thrower(true);
    t.g.launchRemote('M67', FROM, VEL, 2, { pid: 6 });
    t.run(4);
    expect(t.heard).toContain('remoteRelease');
    expect(t.heard).toContain('explode');
    expect(t.ran.length).toBeGreaterThan(0);
  });
});

/**
 * The second reader's (4) on C85c, its placed-charge half: a placed charge (C4, the PMN, the claymore) is laid at rest where
 * its kept event placed it (`GrenadeCore.launchRemote`'s placed branch) and the room tells no report of it (`room.ts`
 * `ownerUpdates`: hand grenades only). Its kept AGE is its `Timer1`'s: a direct welcome's copy carries the room's fuse
 * (`hydrateLive`: `fuse`, `age`), so the adopted copy must start from the same. C4's `Timer1` is the page's own fallback
 * behind the room's `detonate` (`C4_SERVER_DETONATE_GRACE_S_ADAPTATION`); the PMN's is its arming (8 s on the disc), the
 * claymore's held (its Detonator alone).
 */
describe('the second reader\'s (4): a placed charge kept from the load starts from its true age, as a welcome\'s copy does', () => {
  // The disc's C4 timers (research 94's table: Timer1 6, Timer2 0.1), as the repository's other C4 stand-ins (grenade.test.ts).
  const C4: ThrowableRecord = { ...CLAYMORE, name: 'C4', id: 151, fuse: 6, removal: 0.1, explosionDamage: 18, explosionRadius: 50 };
  const AT: [number, number, number] = [0, 50, 0], FACING: [number, number, number] = [0, 0, -1];
  const placer = () => {
    const grid = floor();
    const g = new GrenadeThrower({ grid: () => grid, snapshot: snap, view: () => 'third', actors: () => [], online: () => true });
    g.setRecords([M67, AN_M8, C4]);
    const heard: string[] = [];
    g.on('explode', () => { heard.push('explode'); });
    let t = 0;
    const run = (seconds: number): void => { for (const end = t + seconds; t < end - 1e-9; t += 1 / 60) g.update(1 / 60); };
    return { g, heard, run, at: () => t };
  };
  /**
   * X: kept from the load, `ageTicks` old at the adoption. Y: welcomed directly with a copy at `ageS` -- the ROOM'S age, not
   * the page's: a room keeping time credits a tick a step, so 240 ticks are 4 s of its credited clock, and its `Timer1` ran
   * the game frames its accumulator gave for them (`room.ts` `flyGrenades`: `flight.advance(creditStep / TICK_HZ)`), within
   * one frame of 4 s (its carry). Was (line 10535's (1)): Y fed the page's own rounding, `round(ticks / TICK_HZ /
   * GAME_FRAME_DT)` frames, as if that were the room's, so the test could not see the two part. They part further across a
   * stall of the room's loop -- the page ages by the step count its snapshots carry, the room by its credited clock: COST,
   * named, held from the real room's numbers in match `test/keptChargeStallCost.test.ts`.
   */
  const kept = (ageTicks: number) => { const x = placer(); replayKeptEvents([{ type: 'grenade' }], () => { x.g.launchRemote('C4', AT, FACING, 2, { pid: 11 }, ageTicks); }); return x; };
  const welcomed = (ageS: number) => {
    const y = placer();
    y.g.launchRemote('C4', AT, FACING, 2, { pid: 11, state: 'rest', age: ageS, fuse: C4.fuse - ageS, removal: C4.removal - ageS, bounces: 0 } as never);
    return y;
  };
  const roomAge = 240 / 60;                                   // the room's credited seconds for 240 ticks of a room keeping time

  it('a C4 placed 4 s before the adoption: its fuse and age at the adoption are the room\'s within a game frame (2 s left), not a fresh 6 s', () => {
    const x = kept(240), y = welcomed(roomAge);
    const xs = x.g.stats().live, ys = y.g.stats().live;
    expect(xs.map((l) => l.state)).toEqual(['rest']);
    // The page's own count, whole frames of the stamps' ticks (`launchRemote`'s placed branch) -- named as the page's.
    expect(xs[0]!.fuse).toBeCloseTo(C4.fuse - Math.round(240 / 60 / GAME_FRAME_DT) * GAME_FRAME_DT, 6);
    expect(Math.abs(xs[0]!.fuse - ys[0]!.fuse)).toBeLessThanOrEqual(GAME_FRAME_DT + 1e-9);
    expect(Math.abs(xs[0]!.age - ys[0]!.age)).toBeLessThanOrEqual(GAME_FRAME_DT + 1e-9);
    expect(xs[0]!.pos).toEqual(ys[0]!.pos);
    expect(x.heard).toEqual([]);
  });

  it('the room\'s word: its detonate 2 s after the adoption sets both off together; neither before it', () => {
    const x = kept(240), y = welcomed(roomAge);
    x.run(1.9); y.run(1.9);
    expect([x.heard, y.heard]).toEqual([[], []]);
    x.g.detonateRemote(11); y.g.detonateRemote(11);
    x.run(0.1); y.run(0.1);
    expect([x.heard, y.heard]).toEqual([['explode'], ['explode']]);
  });

  it('the room\'s word lost: the page\'s own fallback (its fuse, then C4_SERVER_DETONATE_GRACE_S_ADAPTATION) goes off on both within a game frame', () => {
    const x = kept(240), y = welcomed(roomAge);
    let xAt: number | null = null, yAt: number | null = null;
    x.g.on('explode', () => { xAt ??= x.at(); }); y.g.on('explode', () => { yAt ??= y.at(); });
    x.run(6); y.run(6);
    expect(yAt).not.toBeNull();
    expect(xAt).not.toBeNull();
    // A game frame of fuse apart at most, each copy's frame boundary met on the next 1/60 s update after it.
    expect(Math.abs(xAt! - yAt!)).toBeLessThanOrEqual(GAME_FRAME_DT + 1 / 60 + 1e-9);
  });
});
