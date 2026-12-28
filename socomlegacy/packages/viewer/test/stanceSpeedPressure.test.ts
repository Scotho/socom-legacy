// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlyCamera } from '../src/camera';
import { ControllerInput } from '../src/controllerInput';
import { noInput, padInput, type Input } from '../src/gamepad';
import { playerLanes, type LaneParts } from '../src/matchLanes';
import { decodeCommands, encodeCommands } from '../src/net/codec';
import { MoverSim } from '../src/net/moverSim';
import { pressureDetector } from '../src/pressureDetect';
import { StanceButton, type StanceMode } from '../src/stanceButton';
import { SETUP_KEY, controllerStanceMode, defaultController, setControllerStanceMode } from '../src/startupSettings';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, packGround, Walker, WalkMode, type Stance } from '../src/walk';

/**
 * LATER 3598 part 2 (the owner, 2026-12-24: "make sure our prone is as fast as the original's"): the same presses the
 * original was given on r0004 (PCSX2 alone, three trials; agent-mail `evidence/lanes-2026-12-22/match/stance-speed/
 * original-pc3`), through the page's own pad reader, lanes and mover, with the room's mover fed the page's commands. The
 * original's figures are a capture read at about one 30 Hz frame, from the frame the pad's byte arrives. It never waits
 * for a move's end, and takes a press after 67 ms of rest (`STANCE_PRESS_REARM_READING`).
 */
const FRAME = 1000 / 30, TRIANGLE = 3;
/** A flat floor at 0, and water (material 11) `depth` over it. */
const flat = (depth = 0) => {
  const quad = (y: number, material: number) => ({ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, y, 200, 200, y, 200, 200, y, -200, -200, y, -200]) });
  const polys = depth ? [quad(0, 25), quad(depth, 11)] : [quad(0, 25)];
  return packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, polys,
    polys.map((q, i) => ({ modelName: q.modelName, path: `${q.path}${i}`, first: i, count: 1 })));
};
const made: WalkMode[] = [];
beforeEach(() => { localStorage.clear(); pressureDetector.clear(); });
afterEach(() => { localStorage.clear(); pressureDetector.clear(); vi.restoreAllMocks(); for (const m of made.splice(0)) m.unbindKey(); });

type Press = { at: number; kind: 'full' | 'light'; ms: number };
/** Plays `presses` at `fps` through the page and the room; a jump press at `jumpAt`; the body each frame. */
function run(mode: StanceMode, fps: number, presses: Press[], o: { depth?: number; jumpAt?: number; runUntil?: number } = {}) {
  const ground = flat(o.depth);
  const p = { index: 0, id: 'DS3', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const c = { ...defaultController(), nativePressure: true, ...(mode === 'separate' ? { prone: TRIANGLE, crouch: TRIANGLE } : {}) };
  localStorage.setItem(`${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, 17, 4])}`, JSON.stringify(c));
  setControllerStanceMode(mode);
  let now = 0;
  const input = new ControllerInput();
  input.waitForRest = false; input.releaseCrouch = true; input.pressClock = () => now;
  const canvas = document.createElement('canvas');
  canvas.setPointerCapture = () => {}; canvas.releasePointerCapture = () => {}; canvas.hasPointerCapture = () => false;
  const fly = new FlyCamera(canvas), walk = new WalkMode(fly);
  made.push(walk);
  walk.setGround(ground, [0, 0, 0]);
  walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
  fly.setPose({ x: 5, y: 40, z: 6, yaw: 0, pitch: 0 });
  fly.groundWish = () => ({ forward: now < (o.runUntil ?? 0) ? 1 : 0, right: 0, boost: false });
  const grid = groundGrid(ground), room = new MoverSim(new Walker(grid), new Traversal(grid, groundPolygons(ground)));
  room.walker.place(5, 30, 6);
  let sent = 0;
  walk.setNetTap((cmd) => { room.apply(decodeCommands(encodeCommands({ viewTick: 0, commands: [{ ...cmd, seq: ++sent }] })).commands[0]!); });
  walk.setMode('walk');
  const l: LaneParts = { walk, stanceButton: new StanceButton(), shoulder() {},
    firearm: { stepZoom: () => 1, switchFireMode: () => 'auto', viewLanes() {}, fire: { reload: () => true } } };
  const dt = 1000 / fps, end = presses.at(-1)!.at + presses.at(-1)!.ms + 2500;
  let before: Input = noInput();
  const rows: { t: number; stance: Stance; moving: string | null; air: boolean }[] = [];
  for (now = 0; now < end; now += dt) {
    // The pad is known to give pressure before the first press, as from the menus: Cross touched on the first read alone.
    p.buttons[0] = { pressed: false, value: now === 0 ? 0.2 : 0 };
    const on = presses.find((q) => now >= q.at && now < q.at + q.ms);
    const v = on ? (on.kind === 'full' ? 1 : 0.2) : 0;
    p.buttons[TRIANGLE] = { pressed: v > 0, value: v };
    const jump = o.jumpAt !== undefined && now >= o.jumpAt && now < o.jumpAt + 50;
    p.buttons[2] = { pressed: jump, value: jump ? 1 : 0 };
    const i = padInput(input.poll({ getGamepads: () => [p] }));
    if (input.crouch) i.crouch = true;
    if (input.prone) i.prone = true;
    walk.setStanceMode(input.stanceByPressure ? 'separate' : controllerStanceMode());
    playerLanes(l, before, i, dt / 1000, { walking: true, menu: false });
    before = i;
    walk.frame(dt / 1000);
    const w = walk['walker'] as Walker;
    expect(room.walker.stance).toBe(w.stance);
    expect(room.walker.action?.name ?? null).toBe(w.action?.name ?? null);
    rows.push({ t: now + dt, stance: w.stance, moving: w.action?.name ?? null, air: w.airborne });
  }
  return { rows, end };
}
/** For each press its request's, its first moving frame's and its rest's time from the press, ms. */
function play(mode: StanceMode, fps: number, presses: Press[]) {
  const { rows, end } = run(mode, fps, presses);
  return presses.map((q, k) => {
    const next = presses[k + 1]?.at ?? end, mine = rows.filter((r) => r.t > q.at && r.t <= next), was = [...rows].reverse().find((r) => r.t <= q.at)!.stance;
    const took = mine.find((r) => r.stance !== was), moved = mine.find((r) => took && r.t >= took.t && r.moving !== null);
    const rest = mine.find((r) => moved && r.t > moved.t && r.moving === null);
    return { from: was, to: took?.stance ?? null, act: took ? took.t - q.at : null, move: moved ? moved.t - q.at : null, rest: rest ? rest.t - q.at : null };
  });
}
const MODES: [string, StanceMode][] = [['COMBINED', 'pop'], ['SEPARATE', 'separate']];
const RATES = [60, 30];
const F = (at: number, ms = 50): Press => ({ at, kind: 'full', ms }), L = (at: number, ms = 50): Press => ({ at, kind: 'light', ms });

describe.each(MODES)('LATER 3598: %s with a pressure pad beside the original, press to rest', (name, mode) => {
  // [press, from, to, the original's three trials at rest]
  const STEPS: [Press, Stance, Stance, number[]][] = [
    [F(1000), 'stand', 'prone', [984, 984, 951]], [F(4000), 'prone', 'stand', [968, 968, 968]], [L(7000), 'stand', 'crouch', [684, 684, 717]],
    [F(10000), 'crouch', 'prone', [834, 868, 834]], [L(13000), 'prone', 'crouch', [884, 918, 884]], [L(16000), 'crouch', 'stand', [667, 667, 667]],
  ];
  it.each(RATES)('each change ends within two game frames of the original\'s, at %i pictures a second', (fps) => {
    const got = play(mode, fps, STEPS.map(([q]) => q));
    got.forEach((g, i) => {
      const [q, from, to, trials] = STEPS[i]!;
      console.log(`  SPEED | ${name} | ${fps}/s | ${from} > ${to} (${q.kind}) | act ${g.act?.toFixed(0)} | first move ${g.move?.toFixed(0)} | at rest ${g.rest?.toFixed(0)} | original ${trials.join(' / ')}`);
    });
    got.forEach((g, i) => {
      const [q, from, to, trials] = STEPS[i]!;
      expect([g.from, g.to]).toEqual([from, to]);
      expect(g.act!, `${from} > ${to}: taken`).toBeLessThanOrEqual((q.kind === 'light' ? q.ms : 0) + 2 * FRAME + 1);
      expect(g.rest!, `${from} > ${to}: at rest, latest`).toBeLessThanOrEqual(Math.max(...trials) + 2 * FRAME + 1);
      expect(g.rest!, `${from} > ${to}: at rest, earliest`).toBeGreaterThanOrEqual(Math.min(...trials) - 2 * FRAME - 1);
    });
  });

  it.each([[300, 60], [300, 30], [100, 60], [100, 30]])('prone, then crouch and prone four times, %i ms at rest between presses, %i pictures a second: every press taken', (rest, fps) => {
    const presses: Press[] = [F(1000)];
    let at = 3500;
    for (let i = 0; i < 4; i++) { presses.push(L(at)); at += 50 + rest; presses.push(F(at)); at += 50 + rest; }
    const got = play(mode, fps, presses);
    console.log(`  QUICK | ${name} | ${fps}/s | ${rest} ms | ${got.map((g) => `${g.to ?? 'MISSED'} ${g.act?.toFixed(0) ?? ''}`).join(', ')} | at rest ${got.at(-1)!.rest?.toFixed(0)}`);
    expect(got.map((g) => g.to)).toEqual(['prone', 'crouch', 'prone', 'crouch', 'prone', 'crouch', 'prone', 'crouch', 'prone']);
  });
});

/**
 * The press on the page's own body where it is not simply taken (`FUN_00594cf0` D:L453351-453425 asks the water; nothing in
 * it asks whether the body is in the air: the request is written and waits for the landing, LATER 1349's rows).
 */
describe.each(MODES)('LATER 3598: %s with a pressure pad, in water and in the air', (_name, mode) => {
  const after = (depth: number, ...ps: Press[]): Stance => run(mode, 60, ps, { depth }).rows.at(-1)!.stance;
  it('water 1 deep: as on the ground', () => {
    expect([after(1, F(1000)), after(1, L(1000)), after(1, F(1000), L(4000)), after(1, F(1000), F(4000))]).toEqual(['prone', 'crouch', 'crouch', 'stand']);
  });
  it('water 5 deep, too deep to lie down: from standing both presses crouch, from crouched both stand', () => {
    expect([after(5, F(1000)), after(5, L(1000)), after(5, L(1000), F(4000)), after(5, L(1000), L(4000))]).toEqual(['crouch', 'crouch', 'stand', 'stand']);
  });
  it('water 9 deep, too deep to crouch: both presses leave him standing', () => {
    expect([after(9, F(1000)), after(9, L(1000))]).toEqual(['stand', 'stand']);
  });
  // A jump from standing is one move with the feet on the floor (`seal_jump`); a running one leaves the ground.
  it.each([
    ['full', 'prone', 'standing'], ['light', 'crouch', 'standing'], ['full', 'prone', 'running'], ['light', 'crouch', 'running'],
  ] as const)('a %s press in a jump waits for its end, then takes him to %s (%s jump)', (kind, to, how) => {
    const { rows } = run(mode, 60, [{ at: 1250, kind, ms: 50 }], { jumpAt: 1000, runUntil: how === 'running' ? 1100 : 0 });
    const up = rows.filter((r) => r.t > 1000 && (how === 'running' ? r.air : r.moving === 'jump'));
    console.log(`  SPEED JUMP | ${mode} | ${how} | ${kind} | in the jump ${up[0]?.t.toFixed(0)}-${up.at(-1)?.t.toFixed(0)} | stance taken ${rows.find((r) => r.t > 1000 && r.stance !== 'stand')?.t.toFixed(0)}`);
    expect(up.length).toBeGreaterThan(20);
    expect(up.at(-1)!.t).toBeGreaterThan(1350);
    expect(new Set(up.map((r) => r.stance))).toEqual(new Set(['stand']));
    expect(rows.at(-1)!.stance).toBe(to);
  });
});
