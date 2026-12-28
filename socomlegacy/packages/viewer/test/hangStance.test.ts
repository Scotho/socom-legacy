import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { TICK, Walker, type Stance, type WalkInput } from '../src/walk';
import { HANG_PRONE_PROBE_READING, Traversal } from '../src/traversal';
import { ObstacleMove } from '../src/zombies/obstacle';

/**
 * HS-093 (reading, pending review): what the buttons and the stick do in a hang.
 *
 * - A stance press writes the request alone (`actor+0x374`) and steps from the pending word, with no test for the hang
 *   (r0004 D4:L494250-494367). The gate answers no request there: `FUN_00558080` D4:L457618-457771 keeps the word under a
 *   one-shot that is no stance transition (D4:L457634-457635) and takes a crouch in states 0 and 2 alone
 *   (D4:L457700, D4:L457729-457732), a stand in 1 and 2; the hang is state 4. After a let-go the
 *   state is 0 and the jump-down's one-shot on top keeps the word (HANGDROP-PC1, research 151 s10.8).
 * - The hang's own tick `FUN_00589990` D4:L484444-484497 reads the stick alone: within the dead zone it holds, any push
 *   ahead over it climbs, any other lets go. It reads no stance and no Action. The jump latch lets go (D4:L456828-456831).
 * - So the request outlives the hang: asked from the tick after the climb's end, or once he has landed from the drop -- about
 *   20 game frames before the original, which waits for the jump-down's clip (a departure, open: research 313 s8.25).
 *
 * Evidence kind: unit test on a synthetic hull with the port's fallback clip shapes; no disc, no fixture, no capture.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };
const stick = (forward: number, right: number): WalkInput => ({ forward, right, boost: false });

const LEDGE = 30;

const quad = (pts: number[], ditype: number, appflags = 0): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

/** A ledge 30 up, its near face at z 0, on an open floor (`traversal.test.ts`'s box). */
function ledgePolys(): WorldPoly[] {
  const [x0, x1, z0, z1, h] = [-10, 10, -30, 0, LEDGE];
  return [
    floor(-100, -100, 100, 100, 0),
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, 1),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, 1),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, 1),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, 1),
    floor(x0, z0, x1, z1, h),
  ];
}

interface Body { w: Walker; t: Traversal }

function run(b: Body, input: WalkInput, until: () => boolean, max: number, what: string): void {
  for (let i = 0; i < max; i++) { if (until()) return; b.w.tick(input); }
  expect(until(), `${what}, within ${max} ticks`).toBe(true);
}

/** A SEAL at the ledge, the climb offered; `stance` his before the climb. */
function atLedge(stance: Stance = 'stand'): Body {
  const polys = ledgePolys();
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const grid = buildGrid(params, [], [], polys, owners);
  const w = new Walker(grid), t = new Traversal(grid, polys);
  w.driver = t;
  w.place(0, 10, 12);
  w.state.yaw = 0;
  if (stance !== 'stand') w.stance = stance;
  const b = { w, t };
  run(b, FORWARD, () => t.climbPrompt() !== null, 400, 'the climb offered');
  return b;
}

const kind = (b: Body): string => b.t.state().kind;
const word = (b: Body): [Stance, Stance | null] => [b.w.stance, b.w.pendingStance];

/** The Action at the ledge, then the stick at rest until he hangs. */
function toHang(b: Body): Body {
  b.t.action();
  run(b, STILL, () => kind(b) === 'hang', 600, 'the hang');
  return b;
}
const hanging = (stance: Stance = 'stand'): Body => toHang(atLedge(stance));

/** A stance button as `MoverSim.stance` and `WalkMode.setStance` route it: the move's while one holds the mover. */
function press(b: Body, stance: Stance): boolean {
  if (b.t.busy()) return b.t.stanceButton(b.w, stance);
  b.w.changeStance(stance);
  return true;
}

/** Up onto the ledge: to the climb's end, then the one tick on which the kept request is asked. */
function up(b: Body): { end: [Stance, Stance | null]; next: [Stance, Stance | null] } {
  b.w.tick(FORWARD);
  expect(kind(b)).toBe('hangUp');
  run(b, STILL, () => kind(b) === 'none', 600, 'the top');
  expect(b.w.state.y).toBeCloseTo(LEDGE, 3);
  const end = word(b);
  b.w.tick(STILL);
  return { end, next: word(b) };
}

/**
 * From the let-go to the ground, the request `kept` on every tick of the push and of the fall and the body standing. He
 * turns along the face as he falls: the crouch gate (`FUN_00558080`, its obstacle ahead) would meet the face he hung from.
 */
function downWith(b: Body, kept: Stance | null): void {
  let fell = false;
  for (let i = 0; i < 600; i++) {
    const pushing = kind(b) === 'hangDown';
    if (!pushing && !b.w.airborne && fell) break;
    expect(word(b), `tick ${i} (${pushing ? 'the push' : 'the fall'})`).toEqual(['stand', kept]);
    if (b.w.airborne) { fell = true; b.w.state.yaw = 90; }
    b.w.tick(STILL);
  }
  expect(fell, 'he fell').toBe(true);
  expect(b.w.airborne, 'he landed').toBe(false);
  expect(b.w.state.y).toBeCloseTo(0, 3);
}
/** Landed: the kept crouch is taken once no one-shot is on top (the landing's clip). */
function crouchesOnTheGround(b: Body): void {
  run(b, STILL, () => b.w.stance === 'crouch', 180, 'the crouch after the landing');
  expect(b.w.pendingStance).toBeNull();
}

describe('HS-093: a stance press in a hang is a request, never a move', () => {
  it.each(['crouch', 'prone'] as const)('%s pressed while hanging: he hangs on', (stance) => {
    const b = hanging();
    expect(press(b, stance)).toBe(true);
    for (let i = 0; i < 60; i++) { b.w.tick(STILL); expect(kind(b), `tick ${i}`).toBe('hang'); }
    expect(b.w.stance).toBe('stand');
  });

  it('stand pressed while hanging: he hangs on, nothing pending', () => {
    const b = hanging();
    expect(press(b, 'stand')).toBe(true);
    for (let i = 0; i < 60; i++) { b.w.tick(STILL); expect(kind(b), `tick ${i}`).toBe('hang'); }
    expect(word(b)).toEqual(['stand', null]);
  });

  it('the crouch waits on the mover, and the next tap steps from it', () => {
    const b = hanging();
    press(b, 'crouch');
    for (let i = 0; i < 10; i++) { b.w.tick(STILL); expect(word(b)).toEqual(['stand', 'crouch']); }
    press(b, 'stand');                                           // the tap from a pending crouch asks the stand
    for (let i = 0; i < 10; i++) { b.w.tick(STILL); expect(word(b)).toEqual(['stand', null]); }
    expect(kind(b)).toBe('hang');
  });

  it('up with a crouch pending: he ends standing and crouches from the next tick', () => {
    const b = hanging();
    press(b, 'crouch');
    b.w.tick(STILL);
    expect(up(b)).toEqual({ end: ['stand', 'crouch'], next: ['crouch', null] });
  });

  it.each([
    ['the stick back', (b: Body): void => b.w.tick(BACK)],
    ['the stick aside', (b: Body): void => b.w.tick(stick(0, 1))],
    ['the jump', (b: Body): void => { expect(b.t.jump(b.w)).toBe(true); }],
  ] as const)('down by %s with a crouch pending: kept through the push and the fall, taken on the ground', (_name, letGo) => {
    const b = hanging();
    press(b, 'crouch');
    b.w.tick(STILL);
    expect(kind(b)).toBe('hang');
    letGo(b);
    expect(kind(b)).toBe('hangDown');
    downWith(b, 'crouch');
    crouchesOnTheGround(b);
  });

  it('pressed in Stand -> Hang: kept into the hang', () => {
    const b = atLedge();
    b.t.action();
    run(b, STILL, () => kind(b) === 'climb', 10, 'Stand -> Hang');
    for (let i = 0; i < 5; i++) b.w.tick(STILL);
    expect(kind(b)).toBe('climb');
    expect(press(b, 'crouch')).toBe(true);
    run(b, STILL, () => kind(b) === 'hang', 600, 'the hang');
    expect(word(b)).toEqual(['stand', 'crouch']);
  });

  it('pressed in Hang -> Climb: kept to the top', () => {
    const b = hanging();
    b.w.tick(FORWARD);
    expect(kind(b)).toBe('hangUp');
    expect(press(b, 'crouch')).toBe(true);
    run(b, STILL, () => kind(b) === 'none', 600, 'the top');
    expect(word(b)).toEqual(['stand', 'crouch']);
    b.w.tick(STILL);
    expect(word(b)).toEqual(['crouch', null]);
  });

  it('pressed in the push off: kept through the fall, taken on the ground', () => {
    const b = hanging();
    b.w.tick(BACK);
    expect(kind(b)).toBe('hangDown');
    expect(press(b, 'crouch')).toBe(true);
    downWith(b, 'crouch');
    crouchesOnTheGround(b);
  });

  it('pressed in the fall: kept, taken on the ground', () => {
    const b = hanging();
    b.w.tick(BACK);
    run(b, STILL, () => kind(b) === 'hangDropFall', 200, 'the fall');
    expect(press(b, 'crouch')).toBe(true);
    downWith(b, 'crouch');
    crouchesOnTheGround(b);
  });

  // The gate asks a prone's clearance probe (`FUN_00552410`) before the state (D4:L457673-457677): HANG_PRONE_PROBE_READING.
  it('a prone pending in the hang is dropped by its probe, which meets the wall he hangs from', () => {
    const b = hanging();
    press(b, 'prone');
    expect(b.w.pendingStance).toBe('prone');
    expect(b.w.proneRefused(), 'the wall ahead').toBe(true);
    b.w.tick(STILL);
    expect(HANG_PRONE_PROBE_READING).toBe('dropped');
    expect(word(b)).toEqual(['stand', null]);
    expect(up(b)).toEqual({ end: ['stand', null], next: ['stand', null] });
  });

  // The jump-down is a one-shot: the gate returns before the probe (D4:L457634-457635), so the prone lasts to the ground.
  it('a prone pressed in the push off: kept through the fall, taken on the ground', () => {
    const b = hanging();
    b.w.tick(BACK);
    expect(press(b, 'prone')).toBe(true);
    downWith(b, 'prone');
    run(b, STILL, () => b.w.stance === 'prone', 180, 'the prone after the landing');
  });
  // HS-064 part 4 (lane-match) owns the writer: a costly non-fatal hit clears the request (D4:L499802-499804).
  it.todo('a non-fatal hit clears the request and he hangs on (joined with HS-064 part 4)');
});

describe('HS-093: the request he brings into the hang', () => {
  it('a crouched SEAL hangs with his crouch pending', () => {
    const b = hanging('crouch');
    for (let i = 0; i < 10; i++) { expect(word(b)).toEqual(['stand', 'crouch']); b.w.tick(STILL); }
    expect(kind(b)).toBe('hang');
  });

  it('a crouched SEAL goes up: stands, then crouches', () => {
    expect(up(hanging('crouch'))).toEqual({ end: ['stand', 'crouch'], next: ['crouch', null] });
  });

  it('a crouched SEAL lets go: crouches once he has landed', () => {
    const b = hanging('crouch');
    b.w.tick(BACK);
    downWith(b, 'crouch');
    crouchesOnTheGround(b);
  });

  it('a standing SEAL whose crouch is still pending at the Action keeps it', () => {
    const b = atLedge();
    b.w.requestStance('crouch');
    toHang(b);
    expect(word(b)).toEqual(['stand', 'crouch']);
  });

  it('a standing SEAL with nothing pending brings none, and lands standing', () => {
    const b = hanging();
    expect(word(b)).toEqual(['stand', null]);
    b.w.tick(BACK);
    downWith(b, null);
    for (let i = 0; i < 120; i++) b.w.tick(STILL);
    expect(word(b)).toEqual(['stand', null]);
  });
});

describe('HS-093: the hang reads the stick and the jump alone', () => {
  it('the Action pressed, held, let go and pressed again: he hangs on', () => {
    const b = hanging();
    b.t.holdAction(true);
    b.t.action();
    for (let i = 0; i < 30; i++) { b.w.tick(STILL); expect(kind(b), `held, tick ${i}`).toBe('hang'); }
    b.t.holdAction(false);
    for (let i = 0; i < 30; i++) { b.w.tick(STILL); expect(kind(b), `let go, tick ${i}`).toBe('hang'); }
    b.t.action();
    for (let i = 0; i < 30; i++) { b.w.tick(STILL); expect(kind(b), `again, tick ${i}`).toBe('hang'); }
  });

  // `FUN_00589990` tests the push's magnitude against the dead zone, then the sign of its forward part alone.
  it.each([
    ['ahead', 1, 0, 'hangUp'],
    ['aside, the least ahead', 0.02, 0.5, 'hangUp'],
    ['aside', 0, 0.5, 'hangDown'],
    ['aside, the least back', -0.02, 0.5, 'hangDown'],
    ['back', -0.5, 0, 'hangDown'],
    ['inside the dead zone', 0.02, 0.02, 'hang'],
  ] as const)('the stick %s (%f, %f): %s', (_name, forward, right, then) => {
    const b = hanging();
    b.w.tick(stick(forward, right));
    expect(kind(b)).toBe(then);
  });
});

/**
 * The walker's request is the only one: what clears it there (a hit's, HS-064 part 4) leaves nothing on the climb to bring
 * it back. The clearing is written here as the walker's own `requestStance(null)`.
 */
describe('HS-093: a request cleared on the walker is gone', () => {
  it.each([
    ['Stand -> Hang', 'climb'],
    ['the hang', 'hang'],
    ['Hang -> Climb', 'hangUp'],
  ] as const)('cleared in %s, brought in and pressed again: he tops the ledge standing', (_name, when) => {
    const b = atLedge('crouch');
    b.t.action();
    run(b, STILL, () => kind(b) === 'climb', 10, 'Stand -> Hang');
    if (when !== 'climb') run(b, STILL, () => kind(b) === 'hang', 600, 'the hang');
    if (when === 'hangUp') b.w.tick(FORWARD);
    expect(kind(b)).toBe(when);
    press(b, 'crouch');
    expect(word(b)).toEqual(['stand', 'crouch']);
    b.w.requestStance(null);
    if (when === 'climb') run(b, STILL, () => kind(b) === 'hang', 600, 'the hang');
    if (when !== 'hangUp') { expect(kind(b)).toBe('hang'); b.w.tick(FORWARD); }
    run(b, STILL, () => kind(b) === 'none', 600, 'the top');
    for (let i = 0; i < 30; i++) { expect(word(b), `tick ${i}`).toEqual(['stand', null]); b.w.tick(STILL); }
  });

  it('cleared in the push off: he lands standing', () => {
    const b = hanging('crouch');
    b.w.tick(BACK);
    press(b, 'crouch');
    b.w.requestStance(null);
    downWith(b, null);
    for (let i = 0; i < 120; i++) b.w.tick(STILL);
    expect(word(b)).toEqual(['stand', null]);
  });
});

describe('HS-093: the hang and its request in a kept state', () => {
  it("a state kept with the climb's old copy of the request brings nothing back", () => {
    const b = hanging();
    const kept = b.t.keep() as unknown as { climbing: Record<string, unknown> };
    b.t.restore({ ...kept, climbing: { ...kept.climbing, request: 'crouch' } } as unknown as ReturnType<Traversal['keep']>);
    expect(kind(b)).toBe('hang');
    expect(up(b)).toEqual({ end: ['stand', null], next: ['stand', null] });
  });

  it('kept in the hang, laid back after a climb began: hanging again with the crouch pending', () => {
    const b = hanging();
    press(b, 'crouch');
    b.w.tick(STILL);
    const body = b.w.saveState(), moves = b.t.keep();
    press(b, 'stand');
    b.w.tick(FORWARD);
    expect(kind(b)).toBe('hangUp');
    b.w.restoreState(body);
    b.t.restore(moves);
    expect(kind(b)).toBe('hang');
    expect(word(b)).toEqual(['stand', 'crouch']);
    expect(up(b)).toEqual({ end: ['stand', 'crouch'], next: ['crouch', null] });
  });
});

describe("HS-093: the test room's zombie leaves the hang by the stick", () => {
  it('climbs the ledge with no stance press', () => {
    const b = atLedge();
    const control = new ObstacleMove(0, false, 900);
    let presses = 0, hung = false;
    const button = b.t.stanceButton.bind(b.t);
    b.t.stanceButton = (w: Walker, stance: Stance): boolean => { presses++; return button(w, stance); };
    for (let i = 0; i < 900 && !(hung && kind(b) === 'none'); i++) {
      b.w.tick(control.input(b.w, b.t), TICK);
      hung ||= kind(b) === 'hang' || kind(b) === 'hangUp';
    }
    expect(hung).toBe(true);
    for (let i = 0; i < 30; i++) b.w.tick(STILL);
    expect(b.w.state.y).toBeCloseTo(LEDGE, 3);
    expect(presses).toBe(0);
  });
});
