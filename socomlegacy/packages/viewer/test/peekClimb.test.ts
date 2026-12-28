import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { MoverSim } from '../src/net/moverSim';
import { Button, type Command } from '../src/net/protocol';
import { Traversal, type TraversalEvent } from '../src/traversal';
import { Walker, type Stance, type WalkInput } from '../src/walk';

/**
 * HS-153 (reading, pending review): the Action let go under a held peek (state 3), r0004.
 *
 * - `FUN_00586110` D4:L482831-482959 reads the body's state on entry (D4:L482841), pops the lean and writes the lean request 2
 *   (D4:L482858-482872), then takes states 0, 1 and 2 alone in every height band (D4:L482885-482887, D4:L482901-482904,
 *   D4:L482918-482920, D4:L482933-482936, D4:L482949-482951): a step up, a crate, a medium climb and a hang are REFUSED from a
 *   peek. Its caller `FUN_005baf80` drops the contact and zeroes the velocity all the same (D4:L511063-511073): the press is
 *   spent. The automatic step-up goes the same way (D4:L510629-510643).
 * - The climb over (`FUN_00586020` D4:L482797-482826) asks no state, nor do the ladder's own tests of state 3 (`FUN_00584cf0`
 *   D4:L482128, `FUN_00584f20` D4:L482221): both work. The climb over's push and the ladder's mount (`FUN_00584bb0`
 *   D4:L482085, `FUN_00584de0` D4:L482178) end the peek.
 * - CLIMB is offered in a peek and asked again every frame (`FUN_005adae0` D4:L503680: states 0, 1, 2, 3 and 6).
 *
 * Evidence kind: unit test on synthetic hulls with the port's fallback clip shapes; no disc, no fixture, no capture.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

/** A box `h` tall and `deep` deep, its near face at z 0, its sides of `app`; a floor on it unless `top` is false. */
function box(h: number, app: number, deep = 30, top = true): WorldPoly[] {
  const [x0, x1, z0, z1] = [-10, 10, -deep, 0];
  return [
    floor(-100, -100, 100, 100, 0),
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, app),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, app),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, app),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, app),
    ...(top ? [floor(x0, z0, x1, z1, h)] : []),
  ];
}
/** A 40 wall at z 0 with a deck behind it and a ladder up it. */
const ladder = (): WorldPoly[] => [
  floor(-100, 0, 100, 100, 0), floor(-100, -100, 100, 0, 40),
  quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
  quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
];

interface Body { w: Walker; t: Traversal; events: TraversalEvent[] }

function body(polys: WorldPoly[], stance: Stance = 'stand'): Body {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const grid = buildGrid(params, [], [], polys, owners);
  const w = new Walker(grid), t = new Traversal(grid, polys), events: TraversalEvent[] = [];
  w.driver = t;
  t.on((e) => events.push(e));
  w.autoStepUp = false;                                           // the owner's setting off: the step up waits for the press
  w.place(0, 10, 12);
  w.state.yaw = 0;
  if (stance !== 'stand') w.stance = stance;
  return { w, t, events };
}
const kind = (b: Body): string => b.t.state().kind;

/** Walked into the face until `offer` is offered. */
function toFace(b: Body, offer: string): void {
  for (let i = 0; i < 400 && b.t.climbPrompt()?.kind !== offer; i++) b.w.tick(FORWARD);
  expect(b.t.climbPrompt()?.kind).toBe(offer);
}
/** At the face with the offer up, the right side held `ticks`: peeking. */
function peeking(polys: WorldPoly[], offer: string, stance: Stance = 'stand', ticks = 5): Body {
  const b = body(polys, stance);
  toFace(b, offer);
  b.t.lean(1);
  for (let i = 0; i < ticks; i++) b.w.tick(STILL);
  expect(b.t.peeking(), 'peeking').toBe(1);
  expect(b.t.climbPrompt()?.kind, 'CLIMB still offered').toBe(offer);
  b.events.length = 0;
  return b;
}
const release = (b: Body): void => { b.t.action(); b.w.tick(STILL); };

const REFUSED = [
  ['a step up', 8, 4, 'step'],
  ['a crate', 12, 4, 'low'],
  ['a medium climb', 27, 1, 'med'],
  ['a hang', 30, 1, 'high'],
] as const;

describe('HS-153: a step up, a crate, a medium climb and a hang are refused from a peek', () => {
  it.each(REFUSED)('%s: nothing starts, the press is spent, the contact and the offer are gone', (_name, h, app, offer) => {
    const b = peeking(box(h, app), offer);
    const at = [b.w.state.x, b.w.state.y, b.w.state.z];
    release(b);
    expect(kind(b)).toBe('none');
    expect(b.w.storedContact(), 'the contact dropped').toBeNull();
    expect(b.t.climbPrompt(), 'the offer out').toBeNull();
    for (let i = 0; i < 60; i++) { b.w.tick(STILL); expect(kind(b), `tick ${i}`).toBe('none'); expect(b.t.climbPrompt()).toBeNull(); }
    expect(b.events).toEqual([]);
    expect([b.w.state.x, b.w.state.y, b.w.state.z]).toEqual(at);
  });

  it("the peek ends on the press's tick and the side still held peeks again on the next", () => {
    const b = peeking(box(12, 4), 'low', 'stand', 60);
    const camera = b.t.peek();
    release(b);
    expect(b.t.peeking()).toBe(0);
    expect(b.t.leanHeld(), "the side is the player's: still held").toBe(1);
    expect(b.t.peek(), 'the camera eases, no snap').toBeGreaterThan(0);
    expect(b.t.peek()).toBeLessThan(camera);
    b.w.tick(STILL);
    expect(b.t.peeking()).toBe(1);
  });

  it('a crouched SEAL: refused, crouched still, no request left', () => {
    const b = peeking(box(12, 4), 'low', 'crouch');
    release(b);
    expect(b.w.storedContact()).toBeNull();
    for (let i = 0; i < 60; i++) b.w.tick(STILL);
    expect(kind(b)).toBe('none');
    expect([b.w.stance, b.w.pendingStance]).toEqual(['crouch', null]);
  });

  it('the peek begun on the tick of the press (the side read again on the release): refused', () => {
    const b = body(box(12, 4));
    toFace(b, 'low');
    b.t.lean(1);
    release(b);
    expect(kind(b)).toBe('none');
    expect(b.w.storedContact()).toBeNull();
    expect(b.t.climbPrompt()).toBeNull();
  });

  it('refused, then the side let go and the face met again: the next press climbs', () => {
    const b = peeking(box(12, 4), 'low');
    release(b);
    expect(b.t.climbPrompt()).toBeNull();
    b.t.lean(0);
    toFace(b, 'low');
    release(b);
    expect(kind(b)).toBe('climb');
  });

  it('the automatic step up: refused too, its contact dropped', () => {
    const b = body(box(8, 4));
    b.w.autoStepUp = true;
    for (let i = 0; i < 400 && b.w.storedContact() === null; i++) b.w.tick(FORWARD);
    expect(b.w.storedContact(), 'the face met').not.toBeNull();
    expect(kind(b), 'met, not yet stepped').toBe('none');
    b.t.lean(1);
    b.w.tick(STILL);
    expect(kind(b)).toBe('none');
    expect(b.w.storedContact()).toBeNull();
    expect(b.events).toEqual([]);
  });

  // No floor behind the step's face: the original asks for none before it refuses (D4:L510629-510643).
  it.each([['pressed', false], ['automatic', true]] as const)('a step up with no floor on it, %s: refused, its contact dropped', (_name, automatic) => {
    const b = body(box(8, 4, 30, false));
    b.w.autoStepUp = automatic;
    for (let i = 0; i < 400 && b.w.storedContact() === null; i++) b.w.tick(FORWARD);
    expect(b.w.storedContact(), 'the face met').not.toBeNull();
    b.t.lean(1);
    if (automatic) b.w.tick(STILL); else release(b);
    expect(kind(b)).toBe('none');
    expect(b.w.storedContact()).toBeNull();
    for (let i = 0; i < 60; i++) { b.w.tick(STILL); expect(kind(b), `tick ${i}`).toBe('none'); }
    expect(b.events).toEqual([]);
  });

  // The controls: right before the cure and after it.
  it('control: the side let go first, then the press: he climbs', () => {
    const b = peeking(box(12, 4), 'low');
    b.t.lean(0);
    b.w.tick(STILL);
    release(b);
    expect(kind(b)).toBe('climb');
  });

  it('control: a press with nothing offered leaves the peek as it is', () => {
    const b = body([floor(-100, -100, 100, 100, 0)]);
    for (let i = 0; i < 60; i++) b.w.tick(STILL);
    b.t.lean(1);
    for (let i = 0; i < 5; i++) b.w.tick(STILL);
    release(b);
    expect(b.t.peeking()).toBe(1);
  });
});

/** The side held through the whole move: no peek on it, the camera eased out from where it stood; he peeks again after it. */
function heldThrough(b: Body, camera: number, moving: () => boolean): void {
  expect(b.t.peeking(), 'the peek ended with the start').toBe(0);
  let last = b.t.peek();
  expect(last, 'the camera eases, no snap').toBeGreaterThan(0);
  expect(last).toBeLessThan(camera);
  for (let i = 0; i < 20 && moving(); i++) {
    b.w.tick(STILL);
    expect(b.t.peeking(), `tick ${i}`).toBe(0);
    expect(b.t.peek(), `tick ${i}`).toBeLessThanOrEqual(last);
    last = b.t.peek();
  }
}

describe('HS-153: a climb over and a ladder work from a peek', () => {
  it('a climb over starts on the press, the peek ended by it; the side still held peeks after it', () => {
    const b = peeking(box(10, 5, 2, false), 'over', 'stand', 60);
    const camera = b.t.peek();
    release(b);
    expect(kind(b)).toBe('climb');
    expect(b.events[0]).toEqual({ type: 'climbStart', kind: 'over' });
    heldThrough(b, camera, () => kind(b) === 'climb');
    for (let i = 0; i < 600 && kind(b) !== 'none'; i++) b.w.tick(STILL);
    expect(kind(b)).toBe('none');
    for (let i = 0; i < 60 && b.t.peeking() === 0; i++) b.w.tick(STILL);
    expect(b.t.peeking()).toBe(1);
  });

  it('a ladder, no console to ask: mounted on the press, the peek ended by it', () => {
    const b = peeking(ladder(), 'ladder', 'stand', 60);
    const camera = b.t.peek();
    release(b);
    expect(kind(b)).toBe('ladderMount');
    expect(b.events[0]).toEqual({ type: 'ladderMount', from: 'bottom' });
    heldThrough(b, camera, () => kind(b).startsWith('ladder'));
  });

  it("a ladder's head: mounted on the press, the peek ended by it and out through the mount", () => {
    const b = body(ladder());
    b.w.place(0, 50, -20);
    b.w.state.yaw = 180;                                           // on the deck, facing the ladder
    toFace(b, 'ladder');
    b.t.lean(1);
    for (let i = 0; i < 60; i++) b.w.tick(STILL);
    expect(b.t.peeking()).toBe(1);
    expect(b.t.climbPrompt()?.kind, 'CLIMB still offered').toBe('ladder');
    b.events.length = 0;
    const camera = b.t.peek();
    release(b);
    expect(b.events[0]).toEqual({ type: 'ladderMount', from: 'top' });
    heldThrough(b, camera, () => kind(b) !== 'none');
  });

  /** A guest's mover at the foot, the ladder offered; one command each `cmd`. */
  function guest() {
    const b = body(ladder()), sim = new MoverSim(b.w, b.t), sent: number[] = [];
    b.t.setLadderNet({ id: 7, selfGrant: false, send: (type) => { sent.push(type); return false; } });
    let seq = 0;
    const cmd = (over: Partial<Command> = {}): void => {
      sim.apply({ seq: ++seq, forward: 0, right: 0, yaw: b.w.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
    };
    for (let i = 0; i < 400 && b.t.climbPrompt()?.kind !== 'ladder'; i++) cmd({ forward: 1 });
    expect(b.t.climbPrompt()?.kind).toBe('ladder');
    return { b, sent, cmd };
  }

  it('a guest asks from the peek, peeks on while he waits, and the grant mounts him and ends it', () => {
    const { b, sent, cmd } = guest();
    for (let i = 0; i < 5; i++) cmd({ buttons: Button.LeanRight });
    expect(b.t.peeking()).toBe(1);
    cmd({ buttons: Button.LeanRight | Button.Action });
    expect(sent, 'the ask sent').toEqual([1]);
    for (let i = 0; i < 5; i++) { cmd({ buttons: Button.LeanRight }); expect(b.t.peeking(), `waiting ${i}`).toBe(1); }
    cmd({ buttons: Button.LeanRight, climbTake: true });
    expect(kind(b)).toBe('ladderMount');
    expect(b.t.peeking()).toBe(0);
  });

  it('asked standing, the side held while he waits: the grant mounts him and ends the peek', () => {
    const { b, sent, cmd } = guest();
    cmd({ buttons: Button.Action });
    expect(sent).toEqual([1]);
    for (let i = 0; i < 5; i++) cmd({ buttons: Button.LeanRight });
    expect(b.t.peeking()).toBe(1);
    cmd({ buttons: Button.LeanRight, climbTake: true });
    expect(kind(b)).toBe('ladderMount');
    expect(b.t.peeking()).toBe(0);
  });
});

describe('HS-153: the offer is asked again on every tick of a peek', () => {
  it.each([['a crate', box(12, 4), 'low'], ['a ladder', ladder(), 'ladder']] as const)('%s: turned away in the peek, the word goes out', (_name, polys, offer) => {
    const b = peeking([...polys], offer);
    b.w.state.yaw = 180;
    b.w.tick(STILL);
    expect(b.t.peeking()).toBe(1);
    expect(b.t.climbPrompt()).toBeNull();
  });

  it('a ladder turned to in the peek: the word comes up', () => {
    const b = body(ladder());
    // 5.0 before the rungs: inside the still body's own line, 1.1 x 1.4 x 3.5 = 5.39 along the facing with no step added
    // (`FUN_0054aa30` D:L415135-415149, D:L415235; the offer's one line in a peek, `ladderHits`). Walked up he comes to rest
    // 7.33 before them: from there CLIMB comes back out of a peek, by the weapon line, and in a peek it does not -- an open
    // departure of the port's (research 313 s8.26, `PEEK_REFUSED_CONTACT_READING`).
    b.w.place(0, 1, 5.2);
    b.w.tick(STILL);
    expect(b.t.climbPrompt()?.kind).toBe('ladder');
    b.w.state.yaw = 180;
    b.t.lean(1);
    for (let i = 0; i < 5; i++) b.w.tick(STILL);
    expect(b.t.peeking()).toBe(1);
    expect(b.t.climbPrompt()).toBeNull();
    b.w.state.yaw = 0;
    b.w.tick(STILL);
    expect(b.t.peeking()).toBe(1);
    expect(b.t.climbPrompt()?.kind).toBe('ladder');
  });
});

describe('HS-153: a kept state', () => {
  it('kept in the peek, laid back after the refused press: peeking with CLIMB offered, and refused again', () => {
    const b = peeking(box(12, 4), 'low');
    const kept = b.w.saveState(), moves = b.t.keep();
    for (let pass = 0; pass < 2; pass++) {
      release(b);
      expect(kind(b), `pass ${pass}`).toBe('none');
      expect(b.t.climbPrompt(), `pass ${pass}`).toBeNull();
      expect(b.t.peeking(), `pass ${pass}`).toBe(0);
      b.w.restoreState(kept);
      b.t.restore(moves);
      expect(b.t.peeking()).toBe(1);
      expect(b.t.climbPrompt()?.kind).toBe('low');
    }
  });

  it('kept after the refused press, laid back later: no offer comes back with it', () => {
    const b = peeking(box(12, 4), 'low');
    release(b);
    const kept = b.w.saveState(), moves = b.t.keep();
    b.t.lean(0);
    toFace(b, 'low');
    b.w.restoreState(kept);
    b.t.restore(moves);
    b.w.tick(STILL);
    expect(b.t.climbPrompt()).toBeNull();
    expect(b.t.peeking(), 'the kept side peeks').toBe(1);
  });
});
