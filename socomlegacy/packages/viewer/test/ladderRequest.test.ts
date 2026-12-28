import { describe, expect, it } from 'vitest';
import type { CollisionOwner, WorldPoly } from '@s2u/scene';
import { Button, groundGrid, groundPolygons, MoverSim, packGround, throttleFrameEnds, Traversal, Walker, type Command } from '../src/sim';
import type { TraversalEvent } from '../src/traversal';
import { LADDER_REQUEST_WAIT, type LadderMessage, type LadderNet } from '../src/ladderRequest';
import { actionInputs, pageSources, type SourcePages } from '../src/actionWiring';
import { GATE_PARAMS } from './helpers/gateTable';

/**
 * R4-LADDER head 2 (d): r0004's ladder request through the port's real movers (`MoverSim` -> `Walker` -> `Traversal`),
 * no game data (reading, pending review; research 391 s2.9).
 *
 * The press on an offered ladder is ImpactFront's ladder branch (`FUN_005b8920` D4:L509797-509842): past the start's
 * own test, an asked record for the same ladder standing does nothing; offline (no console to ask, `DAT_0045d481` 0) the
 * record is written and the grant made at once (`FUN_005b6fe0`, D4:L509823-509831) and the same pre-tick's
 * TickLadderRequest (`FUN_005b76d0`, state 3, D4:L509045) mounts; online the record is written (kind 1, the ladder,
 * state 1, the head or the foot, 150 at `+0x1334`) and the ask sent (`FUN_002bbb30`, D4:L509833-509839). The tick, once
 * a game frame, counts an asked record down while the body may still take the ladder and at under 1 clears it and sends
 * the release, type 4 (D4:L509087-509098). A grant's arrival (`FUN_005b6fe0` D4:L508820-508883) takes the hold and makes
 * the record 3; the next tick asks the start again and mounts (D4:L509028-509045).
 *
 * The port: a `Traversal` with no console (`setLadderNet(null)`, every mover until the room wires one) is the offline
 * path -- the mount on the press's own command, as before (`ladderWord.test.ts`). A guest's console (`LadderNet`: the
 * page's, whose host reads the same command) asks and waits; the arrival rides a command (`Command.climbTake`, which
 * `MoverSim.prepare` lays before the tick) so a re-run takes it on the same command. A host's own body (`selfGrant`)
 * is granted within its ask and mounts on the press as offline.
 */

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

/** `ladderWord.test.ts`'s ladder ground: a 40-high wall at z 0, a ladder 0..40 on it (its head quad 40..50). */
function ladderGround(): ReturnType<typeof packGround> {
  const polys = [
    floor(-100, 0, 100, 100, 0),
    floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return packGround(GATE_PARAMS, polys, owners);
}

type Sent = [LadderMessage, number, number];
interface Mover { sim: MoverSim; t: Traversal; heard: { seq: number; e: TraversalEvent }[]; sent: Sent[]; cmd(over?: Partial<Command>): Command }

/** A mover at [0, 0, z] facing the ladder; `net`: its console ('guest': asks and waits; 'host': its own body, granted at once). */
function mover(net: 'none' | 'guest' | 'host', z = 20): Mover {
  const ground = ladderGround();
  const w = new Walker(groundGrid(ground));
  const t = new Traversal(w.grid, groundPolygons(ground));
  const sim = new MoverSim(w, t);
  expect(w.place(0, 0, z)).toBe(true);
  w.state.yaw = 0;
  const heard: Mover['heard'] = [], sent: Sent[] = [];
  t.on((e) => heard.push({ seq: sim.seq, e }));
  if (net !== 'none') {
    const console: LadderNet = { id: 7, selfGrant: net === 'host', send: (type, ladder, seq) => { sent.push([type, ladder, seq]); return net === 'host' && type === 1; } };
    t.setLadderNet(console);
  }
  let seq = 0;
  const cmd = (over: Partial<Command> = {}): Command => ({ seq: ++seq, forward: 0, right: 0, yaw: w.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
  return { sim, t, heard, sent, cmd };
}

/** Walk in until CLIMB is offered, then press Action on the next command; the press's command. */
function pressAtFoot(g: Mover): Command {
  for (let i = 0; i < 10; i++) g.sim.apply(g.cmd());
  for (let i = 0; i < 400 && g.t.climbPrompt()?.kind !== 'ladder'; i++) g.sim.apply(g.cmd({ forward: 1 }));
  expect(g.t.climbPrompt()?.kind).toBe('ladder');
  const press = g.cmd({ buttons: Button.Action });
  g.sim.apply(press);
  return press;
}

describe('R4-LADDER head 2 (d): the ladder request record and its countdown (r0004 +0x1328..+0x1334) through the real movers', () => {
  it('no console (offline): the press asks, is granted and mounts in its own command; the record clear after, the hold taken', () => {
    const g = mover('none');
    const press = pressAtFoot(g);
    expect(g.heard.map((h) => [h.seq, h.e.type])).toEqual([[press.seq, 'ladderMount']]);
    expect(g.t.climbAsked()).toBe(false);
    expect(g.t.ladderAskState()).toEqual({ state: 0, ladder: -1, top: false, wait: 0, seq: 0 });
    expect(g.t.ladderHeld(), '+0x1062: the ladder held, index 0 of the map list').toBe(0);
  });

  it("a host's own body (selfGrant): granted within its ask and mounted on the press, as offline; the ask sent once", () => {
    const g = mover('host');
    const press = pressAtFoot(g);
    expect(g.sent).toEqual([[1, 0, press.seq]]);
    expect(g.heard.map((h) => [h.seq, h.e.type])).toEqual([[press.seq, 'ladderMount']]);
    expect(g.t.climbAsked()).toBe(false);
    expect(g.t.ladderHeld()).toBe(0);
  });

  it('a guest: the press writes the record (state 1, the ladder, the foot, 150, its command) and sends the ask; nothing mounts', () => {
    const g = mover('guest');
    const press = pressAtFoot(g);
    expect(g.sent).toEqual([[1, 0, press.seq]]);
    // The press's own frame's tick has run (FUN_005b76d0 after the controller's PreTick, D4:L457228 -> D4:L457236).
    const wait = LADDER_REQUEST_WAIT - (throttleFrameEnds(press.seq - 1) ? 1 : 0);
    expect(g.t.ladderAskState()).toEqual({ state: 1, ladder: 0, top: false, wait, seq: press.seq });
    expect(g.t.climbAsked()).toBe(true);
    expect(g.t.state().kind).toBe('none');
    expect(g.heard).toEqual([]);
    expect(g.t.ladderHeld()).toBe(-1);
    // A second press on the same ladder while asked: nothing (D4:L509814-509822) -- no second ask.
    g.sim.apply(g.cmd({ buttons: Button.Action }));
    expect(g.sent).toEqual([[1, 0, press.seq]]);
  });

  it('the countdown runs once a game frame: 150 frames after the press the record clears and the release (type 4) is sent', () => {
    const g = mover('guest');
    const press = pressAtFoot(g);
    let frames = throttleFrameEnds(press.seq - 1) ? 1 : 0, last: Command = press;
    while (g.t.climbAsked()) {
      last = g.cmd();
      if (throttleFrameEnds(last.seq - 1)) frames++;
      g.sim.apply(last);
      expect(frames).toBeLessThanOrEqual(LADDER_REQUEST_WAIT);
    }
    expect(frames).toBe(LADDER_REQUEST_WAIT);
    expect(throttleFrameEnds(last.seq - 1), 'cleared on a frame\'s first tick').toBe(true);
    expect(last.seq - press.seq, 'about 300 commands').toBeGreaterThanOrEqual(2 * LADDER_REQUEST_WAIT - 2);
    expect(g.t.ladderAskState().state).toBe(0);
    expect(g.sent).toEqual([[1, 0, press.seq], [4, 0, last.seq]]);
    expect(g.t.state().kind).toBe('none');
  });

  it("the take (Command.climbTake): the grant's arrival takes the hold and the same command's tick mounts, the record cleared", () => {
    const g = mover('guest');
    pressAtFoot(g);
    for (let i = 0; i < 9; i++) g.sim.apply(g.cmd());
    expect(g.heard).toEqual([]);
    const take = g.cmd({ climbTake: true });
    g.sim.apply(take);
    expect(g.heard.map((h) => [h.seq, h.e.type])).toEqual([[take.seq, 'ladderMount']]);
    expect(g.t.climbAsked()).toBe(false);
    expect(g.t.ladderAskState().state).toBe(0);
    expect(g.t.ladderHeld()).toBe(0);
    expect(g.sent.map((s) => s[0])).toEqual([1]);
  });

  it('a take with no asked record (none, or after the countdown cleared it) does nothing: no mount without the ask', () => {
    const g = mover('guest');
    for (let i = 0; i < 10; i++) g.sim.apply(g.cmd());
    g.sim.apply(g.cmd({ climbTake: true }));
    expect(g.heard).toEqual([]);
    pressAtFoot(g);
    while (g.t.climbAsked()) g.sim.apply(g.cmd());
    g.sim.apply(g.cmd({ climbTake: true }));
    expect(g.heard).toEqual([]);
    expect(g.t.ladderHeld()).toBe(-1);
  });

  it('a re-run from a kept state over the take (keep / restore) takes it on the same command', () => {
    const g = mover('guest');
    pressAtFoot(g);
    for (let i = 0; i < 5; i++) g.sim.apply(g.cmd());
    const kept = g.t.keep(), walker = g.sim.walker.saveState(), seq = g.sim.seq;
    const run = [g.cmd(), g.cmd(), g.cmd({ climbTake: true }), g.cmd()];
    for (const c of run) g.sim.apply(c);
    const first = g.heard.map((h) => [h.seq, h.e.type]);
    expect(first).toEqual([[run[2]!.seq, 'ladderMount']]);
    g.heard.length = 0;
    g.t.restore(kept); g.sim.walker.restoreState(walker); g.sim.seq = seq;
    expect(g.t.ladderAskState().state).toBe(1);
    for (const c of run) g.sim.apply(c);
    expect(g.heard.map((h) => [h.seq, h.e.type])).toEqual(first);
  });
});

/** The page's door source (`pageSources` -> `actionInputs`) over `t`: a door under the reticle, the walk free and alive. */
function pageDoor(t: Traversal): () => boolean {
  const pages: SourcePages & { traversal: { hudClimb(): null; traversal(): Traversal } } = {
    walk: { mode: () => 'walk', isDead: () => false, isLocked: () => false, actionGateShut: () => false },
    doors: { target: () => 0 },
    actions: { target: () => null },
    bomb: null,
    grenade: { c4Target: () => null },
    turrets: { mounted: () => null, prompt: () => null },
    traversal: { hudClimb: () => null, traversal: () => t },
  };
  return () => actionInputs(pageSources(pages)).door === true;
}

/** Turn to face away from the ladder (+z) a few degrees a command, the stick at rest; then `n` commands at a full run. */
function runAway(g: Mover, n: number): void {
  for (let yaw = 10; yaw <= 180; yaw += 10) g.sim.apply(g.cmd({ yaw }));
  for (let i = 0; i < n; i++) g.sim.apply(g.cmd({ yaw: 180, forward: 1 }));
}

describe('R4-LADDER head 2 (e): the pending refusals while a climb request waits (r0004, online, +0x1334 at 1 or more)', () => {
  it('the jump is refused (TryJump FUN_00583490 D4:L481365); once the countdown clears the record it is taken', () => {
    const g = mover('guest');
    pressAtFoot(g);
    expect(g.t.climbAsked()).toBe(true);
    expect(g.sim.apply(g.cmd({ buttons: Button.Jump })).jumped).toBe(false);
    expect(g.sim.jumps).toBe(0);
    while (g.t.climbAsked()) g.sim.apply(g.cmd());
    for (let i = 0; i < 30; i++) g.sim.apply(g.cmd());
    expect(g.sim.apply(g.cmd({ buttons: Button.Jump })).jumped).toBe(true);
  });

  it("the dive to prone is refused (CanDiveToProne FUN_0058a100 D4:L484650): the running prone press goes prone without the dive; the twin with no ask dives", () => {
    const g = mover('guest', 60);
    pressAtFoot(g);
    runAway(g, 70);
    expect(g.t.climbAsked(), 'still asked: the ask does not hold the body').toBe(true);
    const s = g.sim.walker.state;
    expect(s.vx * s.vx + s.vz * s.vz, 'at the dive\'s speed').toBeGreaterThanOrEqual(900);
    expect(g.t.canDive(g.sim.walker)).toBe(false);
    g.sim.apply(g.cmd({ yaw: 180, forward: 1, buttons: Button.Stance, stance: 2 }));
    expect(g.t.inDive()).toBe(false);

    const twin = mover('guest', 60);
    for (let i = 0; i < 10; i++) twin.sim.apply(twin.cmd());
    for (let i = 0; i < 400 && twin.t.climbPrompt()?.kind !== 'ladder'; i++) twin.sim.apply(twin.cmd({ forward: 1 }));
    twin.sim.apply(twin.cmd());                                                 // no press: no ask
    runAway(twin, 70);
    expect(twin.t.climbAsked()).toBe(false);
    twin.sim.apply(twin.cmd({ yaw: 180, forward: 1, buttons: Button.Stance, stance: 2 }));
    expect(twin.t.inDive()).toBe(true);
  });

  it("a door (CanPerformAction FUN_00599b40's type 0, D4:L493577) is not offered by the page's door source while asked; once cleared it is", () => {
    const g = mover('guest');
    const door = pageDoor(g.t);
    for (let i = 0; i < 10; i++) g.sim.apply(g.cmd());
    expect(door(), 'the control: no ask, the door offered').toBe(true);
    pressAtFoot(g);
    expect(g.t.climbAsked()).toBe(true);
    let offered = 0, asked = 0;
    while (g.t.climbAsked()) { if (door()) offered++; asked++; g.sim.apply(g.cmd()); }
    expect(asked).toBeGreaterThan(250);
    expect(offered).toBe(0);
    expect(door()).toBe(true);
  });
});
