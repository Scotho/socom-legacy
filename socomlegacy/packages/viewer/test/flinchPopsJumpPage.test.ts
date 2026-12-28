// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CameraRoot } from '../src/net/cameraRoot';
import { TurretPage } from '../src/turretPage';
import type { WalkMode } from '../src/walk';
import { closeAll, netPage, quad, STILL } from './helpers/netTwin';

/**
 * JUMP-POP on the page (an unpublished note): what is drawn while the re-run's move is
 * let out (`JUMP_POP_EASE_TICKS_ADAPTATION`), and a press the last tick has not sent yet at the hearing. A real `WalkMode`
 * and `NetClient` on a flat floor; no game data. The room is another test's and `xboxWalkingFlinch.test.ts`'s.
 */
afterEach(closeAll);
const FLOOR = [quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor')];
const DIAGONAL = { forward: 1, right: 1, boost: false }, JUMP = 30, HIT = 37, TICK = 1 / 60;

/** The page run to `late` commands past a hit in a standing jump, its stick on a diagonal; `hear` lays the flinch as `netPage.ts` does. */
function jumped(late: number, root: unknown = null) {
  const p = netPage(FLOOR, [-60, 0, 60], 'stand'), base = p.sent(), replayed: number[] = [];
  if (root) p.walk.setCameraRoot(() => root as CameraRoot);
  for (let k = 1; k <= HIT + late; k++) {
    if (k === JUMP) expect(p.walk.jump()).toBe(true);
    p.setWish(k >= JUMP ? DIAGONAL : STILL);
    p.walk.frame(TICK);
  }
  expect(p.sent() - base).toBe(HIT + late);
  const hear = (): void => {
    p.walk.setFlinchPose(() => null, { start: base + HIT + 1, until: base + HIT + 40 }, { clip: 'seal_flinch_rarm', replayed: (a) => { replayed.push(a - base); p.client.replayed(a); } });
  };
  return { p, base, hear, replayed };
}
const drawnOff = (p: ReturnType<typeof netPage>): number[] => { const a = p.w().drawnFeet(), b = p.w().tickFeet(); return a.map((v, i) => v - b[i]!); };

describe('the drawn move', () => {
  it('a knock heard while it is let out re-runs the commands and leaves the drawn offset where it was', () => {
    const { p, base, hear } = jumped(12);
    hear();
    p.walk.frame(TICK); p.walk.frame(TICK * 1.5);                 // two ticks into it, half way to the third
    const was = drawnOff(p);
    expect(Math.hypot(...was), 'still easing').toBeGreaterThan(1);
    expect(p.walk.knock({ velocity: [0, 0, 0], fall: 'proneCover' }, base + HIT + 11)).toBe(true);
    drawnOff(p).forEach((v, i) => expect(v, `axis ${i}`).toBeCloseTo(was[i]!, 9));
  });

  it('it is the walk\'s alone for its six ticks: the turret page\'s own decay waits', () => {
    const { p, hear } = jumped(12);
    const eased: boolean[] = [];
    (p.walk as WalkMode).setTurretHold((_w, easing) => { eased.push(easing); });
    hear();
    for (let i = 0; i < 8; i++) p.walk.frame(TICK);
    expect(eased).toEqual([true, true, true, true, true, true, true, false]);
    expect(Math.hypot(...drawnOff(p))).toBeLessThan(1e-9);
  });
});

describe('a press the last tick has not sent', () => {
  it('a swap pressed just before the hearing rides its command: the re-run waits for that tick, and keeps the swap', () => {
    const { p, hear, replayed } = jumped(6);
    expect(p.walk.swapWeapon('pistol')).not.toBeNull();
    hear();
    expect(replayed, 'no prediction of the gap compared meanwhile').toEqual([HIT]);
    p.walk.frame(TICK);
    expect(p.w().action?.name ?? null, 'the jump off with the tick').not.toBe('jump');
    expect(p.w().swapProgress(), 'the swap plays on the mover').not.toBeNull();
    expect(replayed.length).toBeGreaterThan(1);
  });

  it('a stance pressed just before the hearing is asked on the re-run mover too', () => {
    const { p, hear } = jumped(6);
    p.walk.setStance('crouch');
    hear();
    p.walk.frame(TICK);
    expect(p.w().action?.name ?? null).not.toBe('jump');
    expect([p.w().pendingStance, p.w().stance]).toContain('crouch');
  });
});

/**
 * A page run to `late` commands past a hit in a standing jump with a press waiting or not, the events `hear` lays heard
 * between two ticks. Its camera root is a log of what is laid on it, written again from a re-run's start (`restore`).
 */
function waiting(press: boolean, hear: (h: { flinch(hit: number, clip: string): void; push(hit: number): void; walk: WalkMode }) => void, late = 8) {
  const p = netPage(FLOOR, [-60, 0, 60], 'stand'), base = p.sent();
  let laid: string[] = [];
  const root = { step: (_b: unknown, seq: number) => { laid.push(`${seq - base}`); }, save: () => [...laid], restore: (at: string[]) => { laid = [...at]; return true; },
    startFlinch: (clip: string) => { laid.push(clip); }, push: (clip: string) => { laid.push(clip); }, clearFlinch: () => undefined, rootY: () => 11, idleSeq: () => null, idle: () => null };
  p.walk.setCameraRoot(() => root as unknown as CameraRoot);
  for (let k = 1; k <= HIT + late; k++) {
    if (k === JUMP) expect(p.walk.jump()).toBe(true);
    p.setWish(k >= JUMP ? DIAGONAL : STILL);
    p.walk.frame(TICK);
  }
  if (press) p.walk.jump();                                       // under the jump: it rides the next command and moves nothing
  expect((p.walk as unknown as { pressed: number }).pressed !== 0, 'a press waits').toBe(press);
  const replayed = (a: number): void => p.client.replayed(a);
  hear({
    walk: p.walk,
    flinch: (hit, clip) => { p.walk.setFlinchPose(() => null, { start: base + hit + 1, until: base + hit + 40 }, { clip, replayed }); p.walk.cameraFlinchHeard(clip); },
    push: (hit) => {
      const cut = { start: base + hit + 1, until: base + hit + 43, cutFrom: base + hit + 24 };   // `seal_open_door`'s window (`doorHold.test.ts`)
      p.walk.setFlinchPose(() => null, cut, { reloadGate: false, pushed: true, clip: 'seal_open_door' }); p.walk.cameraFlinchHeard('seal_open_door', true); p.walk.pushHeard(cut, replayed);
    },
  });
  p.walk.frame(TICK);
  const s = p.w().state;
  return { feet: [s.x, s.y, s.z], action: p.w().action?.name ?? null, laid: laid.filter((v, i) => Number.isNaN(Number(v)) || Number.isNaN(Number(laid[i + 1])) || i === laid.length - 1) };
}
const gap = (a: readonly number[], b: readonly number[]): number => Math.hypot(...a.map((v, i) => v - b[i]!));

describe('another event heard while the run waits for its tick', () => {
  it('a second flinch: the run starts at the first hit, and each flinch is on the camera\'s root at its own hit, as the room laid it', () => {
    const two = (press: boolean) => waiting(press, (h) => { h.flinch(HIT, 'seal_flinch_rarm'); h.flinch(HIT + 4, 'seal_flinch_larm'); });
    const plain = two(false), held = two(true);
    expect(gap(plain.feet, held.feet)).toBeLessThan(1e-6);
    expect(held.laid).toEqual([`${HIT}`, 'seal_flinch_rarm', `${HIT + 4}`, 'seal_flinch_larm', `${HIT + 9}`]);
  });

  it('the page\'s own death: the run is made before it, on the living body, as when no press waited', () => {
    const dies = (press: boolean) => waiting(press, (h) => { h.flinch(HIT, 'seal_flinch_rarm'); h.walk.setDead(true); h.walk.setDeathPose(() => null); });
    const plain = dies(false), held = dies(true);
    expect(gap(plain.feet, held.feet)).toBeLessThan(1e-6);
    expect(held.action).toBe(plain.action);
  });

  it('a door\'s push: the body as when no press waited, the flinch on the camera\'s root once at its hit and the push after it', () => {
    const door = (press: boolean) => waiting(press, (h) => { h.flinch(HIT, 'seal_flinch_rarm'); h.push(HIT + 4); });
    const plain = door(false), held = door(true);
    expect(gap(plain.feet, held.feet)).toBeLessThan(1e-6);
    expect(plain.laid).toEqual([`${HIT}`, 'seal_flinch_rarm', `${HIT + 8}`, 'seal_open_door', `${HIT + 9}`]);
    expect(held.laid).toEqual(plain.laid);
  });
});

describe('the ease on the page', () => {
  it('the turret page shrinks no drawn offset the walk is letting out, and any other', () => {
    const { p, hear } = jumped(12);
    const turrets = new TurretPage({
      turrets: () => [], feet: () => null, look: () => ({ yaw: 0, pitch: 0 }), setLook: () => undefined, setLocked: () => undefined, bodyLook: () => null, move: () => undefined,
      net: () => null, clips: () => null, now: () => 0,
    } as unknown as ConstructorParameters<typeof TurretPage>[0]);
    p.walk.setTurretHold((w, eased) => { turrets.holdTick(w, eased); });
    hear();
    const whole = Math.hypot(...p.w().drawOffset);
    expect(whole).toBeGreaterThan(1);
    p.walk.frame(TICK); p.walk.frame(TICK);
    expect(Math.hypot(...p.w().drawOffset) / whole, 'two of its six ticks').toBeCloseTo(4 / 6, 6);
    const other = p.w() as unknown as { drawOffset: number[]; drawnFeet: unknown };
    other.drawOffset = [3, 0, 0];
    turrets.holdTick(p.w(), false);
    expect(other.drawOffset[0], 'an offset of another kind').toBeLessThan(3);
  });

  it('the head\'s drawn eye stands where it stood when the re-run moves the camera\'s root', () => {
    let y = 11;
    const root = { step: () => undefined, save: () => ({}), restore: () => { y = 5; return true; }, startFlinch: () => undefined, push: () => undefined, clearFlinch: () => undefined, rootY: () => y, idleSeq: () => null, idle: () => null };
    const { p, hear } = jumped(12, root);
    p.walk.setScoped(true);
    p.walk.frame(TICK);
    const eye = (): number => p.walk.cameraState()!.drawnEye[1]!;
    const was = eye();
    hear();
    p.walk.frame(0);
    expect(y, 'the re-run laid the root back').toBe(5);
    expect(eye()).toBeCloseTo(was, 6);
  });
});
