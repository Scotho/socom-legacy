import { describe, expect, it } from 'vitest';
import { noInput } from '../src/gamepad';
import type { Team } from '../src/net/protocol';
import { followPose, LEAVER_TO_TEAMMATE_OWNER, SpectatorView, type SpectatorBody, type SpectatorSeat } from '../src/spectatorView';

/**
 * LEAVER-FREECAM (the player's report, 2026-12-08, Desert Glory): "I was spectating [a player]. After he died, I
 * remained in his spectator view. When he subsequently left the game, free camera mode was automatically enabled,
 * allowing me to freely move the camera anywhere on the map." Once the followed leaver's body was gone, the view handed
 * no pose, and the page's fly camera -- which the sticks move each frame before the view stands it (`./matchMount`'s
 * `step`: `fly.update(dt)`, then `net.frame` -> `SpectatorView.frame`) -- flew free while the mode still read follow.
 * The original moves its camera by the sticks only in free (`FUN_002964f0` D:L140442), keeps a leaver's retired actor
 * in its list (`FUN_005998b0` D:L455516-455525) and binds it no other (research 314 §5.4; the second reader's C5/C6):
 * the camera stays on the leaver's last body until a control binds another.
 *
 * The owner's departure over it (LEAVER_TO_TEAMMATE_OWNER, OT.R237 (1)): told of the leave in live play
 * (`SpectatorView.left`), the view goes to the leaver's next living teammate in Right's order; with none it holds as above.
 */

const ALIVE = 64;
const body = (id: number, feet: [number, number, number], alive = true, yaw = 0): SpectatorBody => ({ id, feet, yaw, flags: alive ? ALIVE : 0 });

/** The page as it runs a frame: the stick flies the camera first, then the view stands it where it follows. */
function page(o: { role?: 'player' | 'spectator'; self?: number | null; team?: Team | null; teams?: [number, Team][]; bodies: SpectatorBody[] }) {
  const cam = { x: 0, y: 0, z: 0 };
  const state = { bodies: o.bodies };
  const seat = (): SpectatorSeat => ({
    role: o.role ?? 'spectator', self: o.self ?? null, team: o.team ?? null, teams: new Map(o.teams ?? []), rules: 'classic', ghost: false,
  });
  const view = new SpectatorView({
    bodies: () => state.bodies, seat, leaveSelf: () => {}, returnSelf: () => {},
    // `./matchNet`'s `spectate`: a pose stands the fly camera; null leaves it where it is (and flying with the sticks).
    spectate: (p) => { if (p) { cam.x = p.x; cam.y = p.y; cam.z = p.z; } },
  });
  /** One frame with the stick pushed: the fly camera moves 10 units, then the view's frame runs. */
  const step = (stick = 1): void => { cam.x += stick * 10; cam.z += stick * 10; view.frame(undefined, 1 / 30); };
  /** A pad press and its release (the release acts). */
  const tap = (flag: 'leanRight' | 'leanLeft' | 'action'): void => {
    view.pad({ ...idle(), [flag]: true });
    view.pad(idle());
  };
  /** `NetPage`'s `left`, live: the view told (his side read first), then his body listed no more and his side let go. */
  const leave = (...ids: number[]): void => {
    for (const id of ids) {
      view.left(id, new Map(o.teams ?? []).get(id));
      state.bodies = state.bodies.filter((b) => b.id !== id);
      o.teams = (o.teams ?? []).filter(([t]) => t !== id);
    }
  };
  return { view, cam, state, step, tap, leave };
}

const idle = noInput;

const at = (c: { x: number; y: number; z: number }) => [c.x, c.y, c.z];
const poseAt = (b: SpectatorBody) => { const p = followPose(b); return [p.x, p.y, p.z]; };

describe('LEAVER-FREECAM: a followed player who dies and then leaves never hands the watcher a free camera', () => {
  it("a spectator (the report's steps): follow the player, he dies, he leaves -- the camera stays on his last body however long the stick is pushed; Right still moves on", () => {
    // None of his own team lives (the others are the other side): the hold is what the owner's ruling keeps (OT.R237 (1)).
    const r = page({ teams: [[3, 'seal'], [5, 'terrorist'], [9, 'seal']], bodies: [body(3, [0, 0, 0]), body(5, [100, 10, 200], true, 90), body(9, [-50, 0, 0])] });
    r.tap('leanRight'); r.tap('leanRight');
    expect([r.view.mode, r.view.target]).toEqual(['follow', 5]);
    r.step(0);
    // He dies where he stands: the view stays on the corpse (AD-8).
    const dead = body(5, [104, 8, 200], false, 120);
    r.state.bodies = [body(3, [0, 0, 0]), dead, body(9, [-50, 0, 0])];
    for (let i = 0; i < 5; i++) r.step();
    expect(at(r.cam)).toEqual(poseAt(dead));
    // He leaves the game: the room's next snapshot lists him no more. Retired, then deleted a frame later, and then
    // frame after frame with the stick held: the camera must not fly.
    r.leave(5);
    for (let i = 0; i < 60; i++) {
      r.step();
      expect(at(r.cam)).toEqual(poseAt(dead));
    }
    expect([r.view.mode, r.view.target, r.view.retired.length]).toEqual(['follow', 5, 0]);
    // A control still binds another, from the leaver's slot (LATER 79): Right, the next living after 5.
    r.tap('leanRight');
    expect(r.view.target).toBe(9);
    r.step();
    expect(at(r.cam)).toEqual(poseAt(body(9, [-50, 0, 0])));
  });

  it('a spectator who went free and comes back by X after the leaver is deleted: the camera stands at his last body, not flown', () => {
    // 9 is his teammate: a watcher in free is following no one, so the leave moves nothing (LEAVER_TO_TEAMMATE_OWNER).
    const r = page({ teams: [[5, 'seal'], [9, 'seal']], bodies: [body(5, [100, 10, 200], true, 90), body(9, [-50, 0, 0])] });
    r.tap('leanRight');
    expect(r.view.target).toBe(5);
    r.step(0);
    r.tap('action');                                                  // X: free, the follow remembered
    expect([r.view.mode, r.view.remembered]).toEqual(['free', 'follow']);
    const last = body(5, [140, 10, 260], true, 45);                   // he walks on while the spectator flies
    r.state.bodies = [last, body(9, [-50, 0, 0])];
    r.step();
    r.leave(5);                                                       // and leaves
    for (let i = 0; i < 5; i++) r.step();                             // retired and deleted while free: the stick is the free camera's
    r.tap('action');                                                  // X: back to follow 5
    expect([r.view.mode, r.view.target]).toEqual(['follow', 5]);
    for (let i = 0; i < 30; i++) {
      r.step();
      expect(at(r.cam)).toEqual(poseAt({ ...last, flags: 0 }));
    }
  });

  it('a dead player watching a teammate (classic, benched): the teammate dies, then leaves, no teammate living -- the camera stays on his last body, also once one lives again; Right still moves on', () => {
    const teams: [number, Team][] = [[1, 'seal'], [2, 'seal'], [7, 'seal']];
    const r = page({ role: 'player', self: 1, team: 'seal', teams, bodies: [body(1, [0, 0, 0], false), body(2, [10, 0, 20]), body(7, [5, 0, 5])] });
    r.view.bench();
    r.tap('leanRight');
    expect(r.view.watching).toBe(2);
    const dead = body(2, [12, 0, 22], false, 30);
    r.state.bodies = [body(1, [0, 0, 0], false), dead, body(7, [5, 0, 5], false)];
    for (let i = 0; i < 5; i++) r.step();
    expect(at(r.cam)).toEqual(poseAt(dead));
    r.leave(2);                                                       // he leaves the game
    for (let i = 0; i < 60; i++) {
      if (i === 30) r.state.bodies = [body(1, [0, 0, 0], false), body(7, [5, 0, 5])];   // 7 lives again: no move by itself
      r.step();
      expect(at(r.cam)).toEqual(poseAt(dead));
    }
    expect(r.view.watching).toBe(2);
    r.tap('leanRight');
    expect(r.view.watching).toBe(7);
  });

  it('the rendering host is asked to follow the leaver\'s last body, not alive, every frame after his deletion (WALL-CAM `follow`); the player\'s view is given back', () => {
    const followed: SpectatorBody[] = [];
    let released = 0;
    const state = { bodies: [body(5, [100, 10, 200], true, 90), body(9, [0, 0, 0])] };
    const view = new SpectatorView({
      bodies: () => state.bodies, seat: () => ({ role: 'spectator', self: null, team: null, teams: new Map(), rules: 'classic', ghost: false }),
      spectate: () => {}, leaveSelf: () => {}, follow: (b) => { followed.push(b); }, povRelease: () => { released++; },
    });
    view.pad({ ...idle(), leanRight: true }); view.pad(idle());
    view.frame(undefined, 1 / 30);
    state.bodies = [body(9, [0, 0, 0])];
    for (let i = 0; i < 10; i++) view.frame(undefined, 1 / 30);
    expect(view.retired).toEqual([]);
    expect(followed.length).toBe(11);                                 // every frame, the deleted ones too
    expect(followed.slice(-8).every((b) => b.id === 5 && b.feet[0] === 100 && (b.flags & ALIVE) === 0)).toBe(true);
    expect(released).toBeGreaterThan(0);
  });
});

describe('LEAVER_TO_TEAMMATE_OWNER (OT.R237 (1)): a followed player who leaves, live, hands the view to his next living teammate', () => {
  const teams: [number, Team][] = [[2, 'seal'], [3, 'terrorist'], [5, 'seal'], [6, 'terrorist'], [7, 'seal'], [9, 'seal']];
  const all = (): SpectatorBody[] => teams.map(([id]) => body(id, [id * 10, 0, id]));
  /** A pure watcher following `id`, a frame run. */
  const watching = (id: number, bodies = all()) => {
    const r = page({ teams: [...teams], bodies });
    expect(r.view.followBody(id)).toBe(true);
    r.step();
    return r;
  };

  it("on: `false` is the original's hold", () => {
    expect(LEAVER_TO_TEAMMATE_OWNER).toBe(true);
  });

  it("a pure watcher: the next of the leaver's team after his own place, never the other side (Right takes both), the camera on the new one at once; Right and Left go on from him", () => {
    const r = watching(5);
    r.leave(5);
    r.step();
    expect([r.view.mode, r.view.remembered, r.view.target]).toEqual(['follow', 'follow', 7]);   // not 6, the other side's
    expect(at(r.cam)).toEqual(poseAt(body(7, [70, 0, 7])));
    r.tap('leanLeft');
    expect(r.view.target).toBe(6);                                    // the watcher's own cycle: both sides
    r.tap('leanRight'); r.tap('leanRight');
    expect(r.view.target).toBe(9);
  });

  it('wraps past the last to the first, and steps over a dead teammate', () => {
    const r = watching(9);
    r.state.bodies = all().map((b) => (b.id === 2 ? { ...b, flags: 0 } : b));
    r.leave(9);
    r.step();
    expect(r.view.target).toBe(5);                                    // 9 -> (2 dead) -> 5; 3 is the other side's
  });

  it('only the other side left living: nobody is taken, the camera holds', () => {
    const r = watching(5, all().map((b) => (b.id === 3 || b.id === 5 || b.id === 6 ? b : { ...b, flags: 0 })));
    r.leave(5);
    for (let i = 0; i < 10; i++) r.step();
    expect(r.view.target).toBe(5);
    expect(at(r.cam)).toEqual(poseAt(body(5, [50, 0, 5])));
    r.state.bodies = all().filter((b) => b.id !== 5);                 // his teammates spawn: no move by itself
    for (let i = 0; i < 10; i++) r.step();
    expect(r.view.target).toBe(5);
    expect(at(r.cam)).toEqual(poseAt(body(5, [50, 0, 5])));
  });

  it('two leaves in one frame, the next one too: the one after; and the chosen one leaving later hands on again', () => {
    const r = watching(5);
    r.leave(5, 7);
    r.step();
    expect(r.view.target).toBe(9);
    r.leave(9);
    r.step();
    expect(r.view.target).toBe(2);
    r.leave(2);                                                       // the last of the side
    for (let i = 0; i < 10; i++) r.step();
    expect(r.view.target).toBe(2);
    expect(at(r.cam)).toEqual(poseAt(body(2, [20, 0, 2])));
  });

  it('a leaver who joins again does not pull the view back; another player leaving moves nothing', () => {
    const r = watching(5);
    r.leave(5);
    r.step();
    expect(r.view.target).toBe(7);
    r.state.bodies = all();
    for (let i = 0; i < 5; i++) r.step();
    expect(r.view.target).toBe(7);
    r.leave(2);
    r.step();
    expect(r.view.target).toBe(7);
  });

  it("listed again by the frame (a team switch's `left` then `joined`), or the view moved or reset since: no move", () => {
    const seated = watching(5);
    seated.view.left(5, 'seal');
    seated.step(); seated.step();
    expect(seated.view.target).toBe(5);
    const moved = watching(5);
    moved.leave(5);
    moved.tap('leanRight');
    moved.step();
    expect(moved.view.target).toBe(6);                                // the press's own answer stands
    const turned = watching(5);
    turned.leave(5);
    turned.view.reset();                                              // the round's turnover in the same frame
    turned.step();
    expect([turned.view.mode, turned.view.target]).toEqual(['free', null]);
  });

  it('a dead player: the next living teammate, his own body stepped over, no escortee; then Right goes on from the new one', () => {
    const state = { bodies: [body(1, [0, 0, 0], false), body(2, [20, 0, 2]), body(4, [40, 0, 4]), body(7, [70, 0, 7])] };
    const sides = new Map<number, Team>([[1, 'seal'], [2, 'seal'], [4, 'seal'], [7, 'seal']]);
    let left = 0, returned = 0;
    const view = new SpectatorView({
      bodies: () => state.bodies, seat: () => ({ role: 'player', self: 1, team: 'seal', teams: sides, rules: 'classic', ghost: false }),
      spectate: () => {}, leaveSelf: () => { left++; }, returnSelf: () => { returned++; }, escortee: (id) => id === 4,
    });
    view.bench();
    view.pad({ ...idle(), leanRight: true }); view.pad(idle());
    view.pad({ ...idle(), leanRight: true }); view.pad(idle());
    expect(view.watching).toBe(7);                                    // 2, then 7: never the escortee
    view.frame(undefined, 1 / 30);
    view.left(7, 'seal');
    state.bodies = state.bodies.filter((b) => b.id !== 7);
    view.frame(undefined, 1 / 30);
    expect([view.watching, left, returned]).toEqual([2, 1, 0]);       // past the end, over his own body (1), to 2
    view.pad({ ...idle(), leanRight: true }); view.pad(idle());
    expect([view.watching, returned]).toEqual([null, 1]);             // Right from 2: his own body, the one stop left
  });

  it("the player's view chosen is handed on with the follow, as Right hands it", () => {
    const drawn: number[] = [];
    const state = { bodies: all() };
    const view = new SpectatorView({
      bodies: () => state.bodies, seat: () => ({ role: 'spectator', self: null, team: null, teams: new Map(teams), rules: 'classic', ghost: false }),
      spectate: () => {}, leaveSelf: () => {}, pov: (b) => { drawn.push(b.id); return true; },
    });
    view.followBody(5);
    view.setPov(true);
    view.frame(undefined, 1 / 30);
    view.left(5, 'seal');
    state.bodies = state.bodies.filter((b) => b.id !== 5);
    view.frame(undefined, 1 / 30);
    expect([view.target, view.pov, view.povShown, drawn]).toEqual([7, true, true, [5, 7]]);
  });
});
