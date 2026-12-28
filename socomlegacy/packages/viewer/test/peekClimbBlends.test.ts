import { describe, expect, it } from 'vitest';
import { buildGrid, findLadders, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type WalkInput } from '../src/walk';
import { CLIMB_NO_INTERRUPT, Traversal } from '../src/traversal';
import { MoverSim } from '../src/net/moverSim';
import { Button, type Command } from '../src/net/protocol';

/**
 * CanStartAction kind 1 at r0004 (ledger row r0001 0x005b4340 / r0004 0x005ba680; research 86 s4.1, "r0004's kind 1";
 * reading, pending review). Kind 1 is asked by one caller, the peek's side test (r0004 0x59c800, D4:L494882; r0001
 * `FUN_00596d60`, D:L453938): it is the peek's gate. Against r0001's kind 1 (D:L469337-469402) r0004's
 * (D4:L510703-510781) adds two refusals:
 * (a) r4 0x554630(actor, 1, 1, 1) before the state test (D4:L510704; the function D4:L455944-455974): the ladder's state 5,
 *     a posture-5 top, or the current blend (`actor+0x534`, r4 0x57d220 D4:L478052-478068) 0x2e `Climb off ladder`,
 *     `Ladderslide`, `Ladderslide land` or `Ladder -> slide` (r4 0x40a120 / 0x40a130 / 0x40a110, D4:L537526-537530);
 * (b) the six climb blends after r4 0x583180 (D4:L510728-510741): 0x2a `Climb crate`, r4 0x409e60 `Climb medium`, 0x21
 *     `Stand -> Hang`, r4 0x409e70 `Climb over`, r4 0x409e50 `Step up` (D4:L537438-537442) and 0x2c `Stand -> Ladder` --
 *     refused for the whole clip whatever its phase; r0001 asked no blend there (whether its other terms already refused
 *     mid-climb is not read; research 86 s4.1).
 * r4 0x5ad9f0(actor, 1) (D4:L510723, the function D4:L503634-503657) is r0001's inline throw list (D:L469355-469368),
 * moved into a function: the same eight types, no change.
 *
 * The port: each of these clips is a `Traversal` move that takes the tick whole -- `step` runs a move (`running`) or a
 * ladder kind before it reaches `leanTick` -- so a lean held through any of them peeks on no tick, the stick at rest past
 * the clip's `NoInterrupt` included, and peeks once the move is over. The room runs the same `Traversal` (`MoverSim`).
 * These pins hold that. They passed when written: the port already refused, so there was no RED to commit.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

/** A box from (x0, z0) to (x1, z1), `h` tall on the 0 floor, its four sides of `appflags`, its top a floor (traversal.test.ts's). */
function box(x0: number, z0: number, x1: number, z1: number, h: number, appflags: number, top = true): WorldPoly[] {
  return [
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, appflags),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, appflags),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, appflags),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, appflags),
    ...(top ? [floor(x0, z0, x1, z1, h)] : []),
  ];
}

/** traversal.test.ts's `ladderWorld`: a 40-high wall at z 0, the deck behind at 40, a ladder (span 0..40, cap 40..50). */
function ladderWorld(): WorldPoly[] {
  return [
    floor(-100, 0, 100, 100, 0),
    floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
}

function body(polys: WorldPoly[], z = 12): { w: Walker; t: Traversal } {
  const grid = world(polys);
  const w = new Walker(grid), t = new Traversal(grid, polys);
  w.driver = t;
  w.place(0, 10, z);
  w.state.yaw = 0;                                                // facing -z, the box's near side at z 0
  return { w, t };
}

/** What a lean held through the move saw, tick by tick. */
interface Seen {
  clips: Set<string>;
  /** Ticks a clip of `on` played; of those, ticks past its `NoInterrupt` (`CLIMB_NO_INTERRUPT`), and ticks peeking. */
  on: number; pastNoInterrupt: number; peeked: number;
  /** The camera's eased peek (`Traversal.peek`) at its largest while a clip of `on` played. */
  camera: number;
}

/** Holds the lean to the right with the stick at rest for `ticks` ticks, counting the ticks a clip in `on` plays. */
function holdLean(w: Walker, t: Traversal, on: ReadonlySet<string>, ticks: number, until: () => boolean = () => false): Seen {
  const seen: Seen = { clips: new Set(), on: 0, pastNoInterrupt: 0, peeked: 0, camera: 0 };
  t.lean(1);
  for (let i = 0; i < ticks && !until(); i++) {
    w.tick(STILL);
    const c = t.clip();
    if (!c || !on.has(c.clip)) continue;
    seen.clips.add(c.clip);
    seen.on++;
    const ni = CLIMB_NO_INTERRUPT[c.clip];
    if (ni !== undefined && c.phase > ni) seen.pastNoInterrupt++;
    if (t.peeking() !== 0) seen.peeked++;
    seen.camera = Math.max(seen.camera, Math.abs(t.peek()));
  }
  return seen;
}

/** The ticks, the lean still held and the stick at rest, until the peek is taken (the control: the lean was live). */
function ticksToPeek(w: Walker, t: Traversal, max = 30): number | null {
  for (let i = 0; i < max; i++) { w.tick(STILL); if (t.peeking() === 1) return i + 1; }
  return null;
}

/** Walks into the face until the climb is offered as `kind`, presses Action and runs the press's tick: the climb pushed. */
function pressClimb(w: Walker, t: Traversal, kind: string): void {
  for (let i = 0; i < 200 && t.climbPrompt()?.kind !== kind; i++) w.tick(FORWARD);
  expect(t.climbPrompt()?.kind).toBe(kind);
  t.action();
  w.tick(STILL);
  expect(t.state().kind).toBe('climb');
}

// The port's clips for the six blends (`TRAVERSAL_CLIP`; LATER 1742's map, placeCanFireClimb.test.ts).
const SIX = new Set(['seal_climbcrate', 'seal_climb_medium', 'seal_stand2hang', 'seal_climb_over', 'seal_step_up', 'seal_stand2ladder']);

describe("r0004 CanStartAction kind 1: no peek through the six climb blends (D4:L510728-510741)", () => {
  // The four that end on their feet: the lean held from the push to the clip's end, the stick at rest (so the clip is
  // never cut and runs past its NoInterrupt, where r0001's FUN_00587c20 would have given way to the peek), then held on.
  // `climbClass` (../src/climb): the crate alone to 12, the crate and the medium as one play's two nodes from 12 to 26.5
  // (`FUN_00581110`; the port's `clip()` names the crate's node), the medium alone over 26.5 to 28.
  it.each([
    ['Climb crate (0x2a)', 'seal_climbcrate', 12, 4, 'low'],
    ['Climb crate blended with Climb medium (h 20)', 'seal_climbcrate', 20, 1, 'med'],
    ['Climb medium (r4 0x409e60)', 'seal_climb_medium', 27, 1, 'med'],
    ['Climb over (r4 0x409e70)', 'seal_climb_over', 10, 5, 'over'],
  ] as const)('%s: refused for the whole clip, past its NoInterrupt; the held lean peeks once the climb is over', (_name, clip, h, app, kind) => {
    const polys = [floor(-100, -100, 100, 100, 0), ...(kind === 'over' ? box(-10, -2, 10, 0, h, app, false) : box(-10, -30, 10, 0, h, app))];
    const { w, t } = body(polys);
    pressClimb(w, t, kind);
    const seen = holdLean(w, t, SIX, 600, () => t.state().kind === 'none');
    expect(seen.clips.has(clip), `${clip} played (saw ${[...seen.clips].join(', ')})`).toBe(true);
    expect(seen.pastNoInterrupt, 'ticks past the clip\'s NoInterrupt, the lean held').toBeGreaterThan(0);
    expect(seen.peeked, 'ticks peeking mid-clip').toBe(0);
    expect(seen.camera, 'the camera\'s peek mid-clip').toBe(0);
    expect(t.state().kind).toBe('none');
    expect(ticksToPeek(w, t), 'the held lean peeks once the climb is over').not.toBeNull();
  });

  it('Step up (r4 0x409e50, the automatic one): refused for the whole clip, past its NoInterrupt; peeks once it is over', () => {
    const { w, t } = body([floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 8, 4)]);
    for (let i = 0; i < 200 && w.storedContact() === null; i++) w.tick(FORWARD);   // the walk's hit makes the contact
    w.tick(STILL);                                                // the step-up pushes with the stick at rest (NU-1c B12)
    expect(t.state()).toMatchObject({ kind: 'climb', clip: 'seal_step_up' });
    const seen = holdLean(w, t, SIX, 600, () => t.state().kind === 'none');
    expect(seen.on).toBeGreaterThan(0);
    expect(seen.pastNoInterrupt).toBeGreaterThan(0);
    expect(seen.peeked).toBe(0);
    expect(seen.camera).toBe(0);
    expect(ticksToPeek(w, t)).not.toBeNull();
  });

  it('Stand -> Hang (0x21): refused for the whole clip, past its NoInterrupt, and on through the hang (state 4)', () => {
    const { w, t } = body([floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 30, 1)]);
    pressClimb(w, t, 'high');
    const seen = holdLean(w, t, SIX, 600, () => t.state().kind === 'hang');
    expect(seen.clips.has('seal_stand2hang')).toBe(true);
    expect(seen.pastNoInterrupt).toBeGreaterThan(0);
    expect(seen.peeked).toBe(0);
    expect(t.state().kind).toBe('hang');
    const hang = holdLean(w, t, new Set(['seal_hang']), 60);       // the hang: kind 1's state test (0-3) refuses state 4
    expect(hang.on).toBeGreaterThan(0);
    expect(hang.peeked).toBe(0);
  });

  it('Stand -> Ladder (0x2c), the foot\'s mount: refused for the whole clip and on up the rungs (state 5)', () => {
    const polys = ladderWorld();
    const { w, t } = body(polys, 20);
    expect(findLadders(polys, world(polys))).toHaveLength(1);
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    expect(t.climbPrompt()?.kind).toBe('ladder');
    t.action();
    w.tick(STILL);
    expect(t.state()).toMatchObject({ kind: 'ladderMount', clip: 'seal_stand2ladder' });
    const seen = holdLean(w, t, new Set(['seal_stand2ladder', 'seal_climbladder']), 400, () => t.state().kind === 'ladder');
    expect(seen.clips.has('seal_stand2ladder')).toBe(true);
    expect(seen.peeked).toBe(0);
    expect(t.state().kind).toBe('ladder');
  });
});

describe("r0004 CanStartAction kind 1: no peek through the ladder's own blends (r4 0x554630(actor, 1, 1, 1), D4:L510704)", () => {
  const LADDER_CLIPS = new Set(['seal_stand2ladder', 'seal_climbladder', 'seal_climboffladder', 'seal_ladder2slide', 'seal_ladderslide', 'seal_ladderslide_land']);

  it('Climb off ladder (0x2e) at the head: refused through it; the held lean peeks on the deck', () => {
    const polys = ladderWorld();
    const { w, t } = body(polys, 20);
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    t.action();
    w.tick(FORWARD);
    for (let i = 0; i < 3000 && t.state().kind !== 'ladderOffTop'; i++) w.tick(FORWARD);
    expect(t.state()).toMatchObject({ kind: 'ladderOffTop', clip: 'seal_climboffladder' });
    const seen = holdLean(w, t, LADDER_CLIPS, 400, () => t.state().kind === 'none');
    expect(seen.clips.has('seal_climboffladder')).toBe(true);
    expect(seen.peeked).toBe(0);
    expect(seen.camera).toBe(0);
    expect(w.state.y).toBeCloseTo(40, 6);                         // on the deck
    expect(ticksToPeek(w, t)).not.toBeNull();
  });

  it('Ladder -> slide, Ladderslide and Ladderslide land: refused through all three; the held lean peeks at the foot', () => {
    const polys = ladderWorld();
    const { w, t } = body(polys, 20);
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    t.action();
    w.tick(FORWARD);
    for (let i = 0; i < 400 && t.state().kind !== 'ladder'; i++) w.tick(FORWARD);
    for (let i = 0; i < 800 && w.state.y <= 12; i++) w.tick(FORWARD);
    t.action();
    w.tick(STILL);
    expect(t.state().kind).toBe('ladderSlide');
    const seen = holdLean(w, t, LADDER_CLIPS, 800, () => t.state().kind === 'none');
    for (const c of ['seal_ladder2slide', 'seal_ladderslide', 'seal_ladderslide_land']) expect(seen.clips.has(c), c).toBe(true);
    expect(seen.peeked).toBe(0);
    expect(seen.camera).toBe(0);
    expect(w.state.y).toBe(0);
    expect(ticksToPeek(w, t)).not.toBeNull();
  });

  it("the step-off at the foot (0x2c played backwards): refused through it; the held lean peeks once off", () => {
    const polys = ladderWorld();
    const { w, t } = body(polys, 20);
    for (let i = 0; i < 400 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    t.action();
    w.tick(FORWARD);
    for (let i = 0; i < 400 && t.state().kind !== 'ladder'; i++) w.tick(FORWARD);
    for (let i = 0; i < 400 && w.state.y <= 10; i++) w.tick(FORWARD);
    for (let i = 0; i < 800 && t.state().kind !== 'ladderOffBottom'; i++) w.tick(BACK);
    expect(t.state()).toMatchObject({ kind: 'ladderOffBottom', clip: 'seal_stand2ladder' });
    const seen = holdLean(w, t, LADDER_CLIPS, 400, () => t.state().kind === 'none');
    expect(seen.on).toBeGreaterThan(0);
    expect(seen.peeked).toBe(0);
    expect(w.state.y).toBe(0);
    expect(ticksToPeek(w, t)).not.toBeNull();
  });
});

const cmd = (seq: number, buttons = 0): Command => ({ seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons, stance: 0, weapon: 0 });

describe("r0004 CanStartAction kind 1 at the room's mover (MoverSim): the same refusal from the command's lean bit", () => {
  it('Climb crate: a LeanRight command each tick of the climb peeks on none; once the climb is over it peeks', () => {
    const { w, t } = body([floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12, 4)]);
    for (let i = 0; i < 200 && t.climbPrompt()?.kind !== 'low'; i++) w.tick(FORWARD);
    expect(t.climbPrompt()?.kind).toBe('low');
    const sim = new MoverSim(w, t);
    let seq = 1;
    sim.apply(cmd(seq++, Button.Action));
    expect(t.state()).toMatchObject({ kind: 'climb', clip: 'seal_climbcrate' });
    let on = 0, past = 0, peeked = 0;
    for (let i = 0; i < 600 && t.state().kind === 'climb'; i++) {
      sim.apply(cmd(seq++, Button.LeanRight));
      const c = t.clip();
      if (c?.clip !== 'seal_climbcrate') continue;
      on++;
      if (c.phase > CLIMB_NO_INTERRUPT.seal_climbcrate!) past++;
      if (t.peeking() !== 0) peeked++;
    }
    expect(on).toBeGreaterThan(0);
    expect(past).toBeGreaterThan(0);
    expect(peeked).toBe(0);
    expect(t.state().kind).toBe('none');
    let after: number | null = null;
    for (let i = 0; i < 30 && after === null; i++) { sim.apply(cmd(seq++, Button.LeanRight)); if (t.peeking() === 1) after = i + 1; }
    expect(after, 'the room peeks once the climb is over').not.toBeNull();
  });
});
