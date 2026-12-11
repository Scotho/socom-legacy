import { describe, expect, it } from 'vitest';
import { buildGrid, GAME_FRAME_DT, gridCast, launchGrenade, M67, stepGrenade, type Grenade, type Grid, type GridParams, type V3, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower, type GrenadeSource } from '../src/grenade';
import type { PlaySnapshot } from '../src/walk';

/**
 * LATER 1965 GRENADE-PAGE-FOLLOWS-ROOM, the page's side (R400, A(ii); reading, pending review). The original's non-owner
 * copy flies on its own physics but online never goes off on its fuse or on impact, never rests and never removes itself
 * (each gated on the owner's bits: `FUN_003c99a0` D:L319885-319886, `FUN_003c8920` D:L319477-319478, `FUN_003c8f50`
 * D:L319680-319684, `FUN_003c9fb0` D:L320113-320116; r0004 twins unchanged), and each owner update OVERWRITES it (`FUN_002c16a0` D:L163703-163735: the
 * position, then the velocity -- an exact zero puts it at rest -- then the state, 2 = burst now). The room is the port's
 * owner, so every page's copy -- the thrower's own included -- is a non-owner copy. Where the original overwrites as the
 * update arrives, the page takes the room's state AT the room's frame and flies it forward to its own frame
 * (`GRENADE_CORRECT_REFLY_ADAPTATION`, ours: the thrower's copy runs ahead of the room by his line latency, and a snap
 * would pull it back along its arc at every update, online at most every 50 ms).
 */

const snap = (over: Partial<PlaySnapshot> = {}): PlaySnapshot => ({
  feet: [100, 50, 200], yaw: 90, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand',
  landing: null, jumps: 0, ...over,
} as PlaySnapshot);

/** A floor at y 50 (a bouncing material). */
const floorGrid = (): Grid => {
  const poly: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/p0', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0, points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]) };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [poly], [{ modelName: 'worldmodel', path: 'worldmodel/p00', first: 0, count: 1 }]);
};

function page(online: boolean, extra: Partial<GrenadeSource> = {}): { g: GrenadeThrower; grid: Grid; booms: V3[] } {
  const grid = floorGrid();
  const g = new GrenadeThrower({ grid: () => grid, snapshot: () => snap(), view: () => 'third', online: () => online, roomOwnsGrenades: () => online, ...extra });
  const booms: V3[] = [];
  g.on('explode', (e) => booms.push([...e.pos] as V3));
  return { g, grid, booms };
}

/** Game frames of a page run at 60 Hz for `n` page frames: the copy's own frame count advances by these. */
const pageFrames = (g: GrenadeThrower, n: number): void => { for (let i = 0; i < n; i++) g.update(1 / 60); };

/** The flight `ref` flown `k` game frames on the hull. */
function flown(grid: Grid, from: V3, vel: V3, k: number): Grenade {
  const ref = launchGrenade([...from], [...vel], M67), cast = gridCast(grid, '');
  for (let i = 0; i < k; i++) stepGrenade(ref, GAME_FRAME_DT, cast);
  return ref;
}

const FROM: V3 = [0, 80, 0], VEL: V3 = [120, 90, 0];
type Correct = { pid: number; frame: number; pos?: V3; velocity?: V3; state?: 'flight' | 'rest' | 'detonated' };
const correct = (g: GrenadeThrower, u: Correct): void => (g as unknown as { correct(u: Correct): void }).correct(u);

describe('LATER 1965: a page\'s copy follows the room\'s owner updates (FUN_002c16a0; GRENADE_CORRECT_REFLY_ADAPTATION)', () => {
  it('a copy that flew what the room flew is not moved by the room\'s update (the re-fly lands where it was)', () => {
    const { g, grid } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 20);                                       // ~10 game frames on
    const before = [...g.stats().live[0]!.pos];
    const room = flown(grid, FROM, VEL, 6);                  // the room's state 6 frames in (behind the page)
    correct(g, { pid: 7, frame: 6, pos: [...room.pos] as V3, velocity: [...room.vel] as V3 });
    const after = g.stats().live[0]!.pos;
    for (let k = 0; k < 3; k++) expect(after[k]).toBeCloseTo(before[k]!, 6);
  });

  it('a copy that parted from the room takes the room\'s path: the room\'s state at its frame, flown on to the copy\'s own frame', () => {
    const { g, grid } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 20);
    const own = flown(grid, FROM, VEL, 0);
    let frames = 0;                                          // the copy's own game frames since its launch
    while (Math.abs(own.pos[0] - g.stats().live[0]!.pos[0]) > 1e-9 && frames < 40) { stepGrenade(own, GAME_FRAME_DT, gridCast(grid, '')); frames++; }
    expect(frames).toBeGreaterThan(6);
    // The room met a body at frame 6 and turned the grenade back at 0.3 of its speed (FIX A's body bounce).
    const room = flown(grid, FROM, VEL, 6);
    const turned: V3 = [-0.3 * room.vel[0], 0.3 * room.vel[1], 0.3 * room.vel[2]];
    correct(g, { pid: 7, frame: 6, pos: [...room.pos] as V3, velocity: turned });
    const want = launchGrenade([...room.pos] as V3, turned, M67);
    Object.assign(want, { age: room.age, fuse: room.fuse, bounces: room.bounces, firstBounce: room.firstBounce });
    for (let i = 6; i < frames; i++) stepGrenade(want, GAME_FRAME_DT, gridCast(grid, ''));
    const at = g.stats().live[0]!.pos;
    for (let k = 0; k < 3; k++) expect(at[k]).toBeCloseTo(want.pos[k]!, 4);
    expect(at[0]).toBeLessThan(own.pos[0]);                  // pulled back onto the room's side, not left on its own arc
  });

  it('online, a copy never bursts on its own fuse; it bursts on the room\'s word, at the room\'s point (state 2 with the position)', () => {
    const { g, booms } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 4);
    correct(g, { pid: 7, frame: 2, velocity: [...VEL] });    // the room tells it (an agreeing velocity): it follows the room from here
    pageFrames(g, 60 * 5);                                   // past M67's 3 s fuse
    expect(booms).toEqual([]);
    const P: V3 = [310, 50.5, -4];
    correct(g, { pid: 7, frame: 150, pos: P, velocity: [0, 0, 0], state: 'detonated' });
    pageFrames(g, 2);
    expect(booms.length).toBe(1);
    for (let k = 0; k < 3; k++) expect(booms[0]![k]).toBeCloseTo(P[k]!, 6);
  });

  it('the thrower\'s OWN copy, once the room\'s placed names it, is corrected and bursts only on the room\'s word too', () => {
    const { g, booms } = page(true);
    let from: V3 | null = null;
    g.on('throw', (t) => { from = [...t.from] as V3; });
    g.select('M67');
    g.throwNow(4 * GAME_FRAME_DT);
    pageFrames(g, 30);
    expect(from).not.toBeNull();
    g.tagOwn('M67', from!, 41);
    expect(g.stats().live[0]!.pid).toBe(41);
    const was = [...g.stats().live[0]!.pos];
    correct(g, { pid: 41, frame: 2, pos: [from![0], from![1], from![2]], velocity: [0, 0, 0] });   // the room: at rest at the hand
    expect(g.stats().live[0]!.pos).not.toEqual(was);
    pageFrames(g, 60 * 5);
    expect(booms).toEqual([]);                               // no burst of its own online
  });

  it('a copy the room never told (an older room build, a recording made before the room told projectile) keeps its own fuse', () => {
    const { g, booms } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 60 * 4);
    expect(booms.length).toBe(1);
  });

  it('a page the room does not tell (the frozen Xbox page: online, no roomOwnsGrenades) keeps its own fuse', () => {
    const grid = floorGrid(), booms: V3[] = [];
    const g = new GrenadeThrower({ grid: () => grid, snapshot: () => snap(), view: () => 'third', online: () => true });
    g.on('explode', (e) => booms.push([...e.pos] as V3));
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 60 * 4);
    expect(booms.length).toBe(1);
  });

  it('offline (no room), a copy keeps its own fuse, as before', () => {
    const { g, booms } = page(false);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 60 * 4);
    expect(booms.length).toBe(1);
  });

  // The review (Codex cx-1965-nadeown F3-F5): the original overwrites only the fields an update carries, on the copy as it
  // stands; the page re-flies from the room's frame, so it takes ITS OWN state at that frame (the whole of it: the bounce
  // count, the first bounce, the age, the fuse, the removal, the tumble), overwrites the fields sent, and flies that on.
  it("a velocity-only update with the copy ahead: its own state at the room's frame, the velocity overwritten, flown on", () => {
    const { g, grid } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 20);
    const own = (g as unknown as { live: { frames?: number }[] }).live[0]!.frames!;
    expect(own).toBeGreaterThan(8);
    const v: V3 = [-30, 20, 5];
    correct(g, { pid: 7, frame: 6, velocity: v });
    const want = flown(grid, FROM, VEL, 6);
    want.vel = [...v];
    for (let i = 6; i < own; i++) stepGrenade(want, GAME_FRAME_DT, gridCast(grid, ''));
    const got = g.stats().live[0]!.pos;
    for (let k = 0; k < 3; k++) expect(got[k]).toBeCloseTo(want.pos[k]!, 4);
  });

  it("a position-only update: the copy's own velocity AT the room's frame is kept, not its later one", () => {
    const { g, grid } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 20);
    const own = (g as unknown as { live: { frames?: number }[] }).live[0]!.frames!;
    const P: V3 = [20, 95, 3];
    correct(g, { pid: 7, frame: 4, pos: P });
    const want = flown(grid, FROM, VEL, 4);
    want.pos = [...P];
    for (let i = 4; i < own; i++) stepGrenade(want, GAME_FRAME_DT, gridCast(grid, ''));
    const got = g.stats().live[0]!.pos;
    for (let k = 0; k < 3; k++) expect(got[k]).toBeCloseTo(want.pos[k]!, 4);
  });

  it('an agreeing update from before the copy\'s first bounce, told twice, leaves the copy as it was (bounces, timers)', () => {
    const { g, grid } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 160);                                      // ~80 game frames: past the first bounce off the floor
    const pick = (x: Grenade) => ({ pos: [...x.pos], vel: [...x.vel], bounces: x.bounces, firstBounce: x.firstBounce, age: x.age, fuse: x.fuse, removal: x.removal, tumble: [...x.tumble], state: x.state });
    const live = (): Grenade => (g as unknown as { live: { g: Grenade }[] }).live[0]!.g;
    expect(live().bounces).toBeGreaterThan(0);
    const w = pick(live());
    const room = flown(grid, FROM, VEL, 5);
    expect(room.bounces).toBe(0);
    for (let n = 0; n < 2; n++) correct(g, { pid: 7, frame: 5, pos: [...room.pos] as V3, velocity: [...room.vel] as V3 });
    const is = pick(live());
    expect(is.bounces).toBe(w.bounces);
    expect(is.firstBounce).toBe(w.firstBounce);
    expect(is.state).toBe(w.state);
    for (const key of ['age', 'fuse', 'removal'] as const) expect(is[key]).toBeCloseTo(w[key], 9);
    for (const key of ['pos', 'vel', 'tumble'] as const) for (let k = 0; k < 3; k++) expect(is[key][k]).toBeCloseTo(w[key][k]!, 4);
  });

  it('an update older than the kept frames overwrites in place, and the kept frames start again from it (a later update does not restore the old path)', () => {
    const { g } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 20);
    const live = (g as unknown as { live: { frames?: number; hist?: { frame: number }[] }[] }).live[0]!;
    const own = live.frames!;
    live.hist = live.hist!.filter((s) => s.frame >= own - 2);    // as if the copy were held longer than the kept frames
    const P: V3 = [55, 66, 77];
    correct(g, { pid: 7, frame: own - 5, pos: P });             // older than any kept frame: in place
    expect(g.stats().live[0]!.pos).toEqual(P);
    correct(g, { pid: 7, frame: own - 1, velocity: [1, 2, 3] }); // a kept frame of the OLD path: must not bring it back
    const at = g.stats().live[0]!.pos;
    for (let k = 0; k < 3; k++) expect(Math.abs(at[k]! - P[k]!)).toBeLessThan(1);
  });

  it('a correction rebuilds the debug trail from the corrected path (no rejected arc kept)', () => {
    const { g } = page(true, { trail: true } as Partial<GrenadeSource>);
    (g as unknown as { trail: boolean }).trail = true;
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 20);
    const P: V3 = [500, 300, 500];
    correct(g, { pid: 7, frame: 3, pos: P });
    const trail = (g as unknown as { live: { trail: V3[] }[] }).live[0]!.trail;
    expect(trail.length).toBeGreaterThan(0);
    // up to the room's frame 3 the paths agree (x <= 12 of the launch); past it, only the corrected path near P
    for (const p of trail) expect(p[0] <= FROM[0] + 13 || Math.hypot(p[0] - P[0], p[2] - P[2]) < 100).toBe(true);
    expect(trail.some((p) => Math.hypot(p[0] - P[0], p[2] - P[2]) < 100)).toBe(true);
  });

  it('a correction made with the trail off still drops the rejected arc (shown again when the trail is turned on)', () => {
    const { g } = page(true);
    const t = g as unknown as { trail: boolean; live: { trail: V3[] }[] };
    t.trail = true;
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 20);
    t.trail = false;
    const P: V3 = [500, 300, 500];
    correct(g, { pid: 7, frame: 3, pos: P });
    t.trail = true;
    for (const p of t.live[0]!.trail) expect(p[0] <= FROM[0] + 13 || Math.hypot(p[0] - P[0], p[2] - P[2]) < 100).toBe(true);
  });

  it('a state-only rest puts the copy at rest (the room\'s "at rest" with no velocity sent)', () => {
    const { g } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 10);
    const own = (g as unknown as { live: { frames?: number }[] }).live[0]!.frames!;
    correct(g, { pid: 7, frame: own, state: 'rest' });
    const now = (g as unknown as { live: { g: Grenade }[] }).live[0]!.g;
    expect(now.state).toBe('rest');
    expect(now.vel).toEqual([0, 0, 0]);
  });

  it('an update for an unknown pid, or an own copy not yet named by placed, changes nothing', () => {
    const { g } = page(true);
    g.launchRemote('M67', [...FROM], [...VEL], 2, { pid: 7 });
    pageFrames(g, 10);
    const was = [...g.stats().live[0]!.pos];
    correct(g, { pid: 99, frame: 3, pos: [0, 0, 0], velocity: [0, 0, 0] });
    expect(g.stats().live[0]!.pos).toEqual(was);
  });
});
