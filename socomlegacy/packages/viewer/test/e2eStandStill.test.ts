// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { FlyCamera } from '../src/camera';
import { loadMap } from '../src/loadMap';
import { simClipsFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import { groundGrid, groundPolygons, TICK, Walker, WalkMode, type GroundData, type WalkInput } from '../src/walk';
import { shortTurn } from '../src/yaw';
import { CRATE_OFF_YAW, feetStillInPage, STILL } from '../e2e/standStill';

/**
 * LATER 2494 (#1091; a test instrument, product track): menuFrostfire's bdoor_4 case aims from the feet the moment a walk
 * returns (A) and turns off the crate the moment the feet read its top (B). `feetStillInPage` is the spec's wait before
 * either, run here over a real `WalkMode` behind the menu hook's `feet` / `traversal` lines, each animation frame one
 * page frame (`WalkMode.frame`). A: a run, the stick let go: the body glides on; the read returns where it stops.
 * B: Frostfire's crate (`worldmodel/crates1/prop02`, top 111.85) climbed with the disc's clips from the spec's lane: the
 * feet read the top while the climb still runs and holds the facing (`Traversal.yaw`, written over the camera by
 * `WalkMode.look`), so a turn made then is undone; the read waits for the move's end, and the turn after it takes.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const MP2 = fixture('RUN/MP2.ZDB');
const PACK = fixture('RUN/MOTION_P.ZAR');

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};
const RUN: WalkInput = { forward: 1, right: 0, boost: false };
const flatDist = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);

/** The spec's crate lane (`CRATE_STAND` x, inside `CRATE_LANE` 939.3-940.3), south of the crate's face, facing it (yaw 0). */
const LANE_X = 939.8, LANE_Z = 790, TOP = 111.85;

const made: WalkMode[] = [];
afterEach(() => {
  for (const m of made.splice(0)) m.unbindKey();
  vi.unstubAllGlobals();
  delete (window as { __frontEndMatch?: unknown }).__frontEndMatch;
});

function walkOn(ground: GroundData, x: number, eyeY: number, z: number, factory?: (mode: WalkMode) => void): { fly: FlyCamera; mode: WalkMode } {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  const mode = new WalkMode(fly, () => undefined);
  made.push(mode);
  factory?.(mode);
  mode.setGround(ground, null);
  fly.setPose({ x, y: eyeY, z, yaw: 0, pitch: 0 });
  expect(mode.setMode('walk')).toBe(true);
  return { fly, mode };
}

/** The menu hook's two reads over `mode`, and each animation frame one page frame of it. */
function page(mode: WalkMode): void {
  (window as unknown as { __frontEndMatch: unknown }).__frontEndMatch = {
    feet: () => mode.feet(),
    traversal: () => ({ kind: (mode.traversal() as Traversal | null)?.state().kind ?? 'none' }),
  };
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    setTimeout(() => { mode.frame(TICK); cb(performance.now()); }, 0);
    return 1;
  });
}

/**
 * A's motion, a MODEL (not the page's mover): DOOR-LOOK-4 (box evidence, #1091) saw the menu page's feet move on for
 * about a third of a second after `walkTo` returned. Offline the port's walker stops on the tick the stick is let go
 * (`Walker.throttle`'s idle stick zeroes the ramp, `src/mover.ts`), so that motion is the networked page's; its source is
 * not established here. Modelled as a decaying slide over frames, with frames that move nothing between (a frame that
 * ran no tick) -- what the read must not take for rest.
 */
function slidingHook(): { feet: () => [number, number, number]; frame: () => void; rest: [number, number, number] } {
  let k = 0;
  const at: [number, number, number] = [584, 142, 1125];
  const step = (n: number): number => (n < 40 && n % 3 !== 2 ? 0.6 * 0.88 ** n : 0);   // every third frame runs no tick
  const rest: [number, number, number] = [...at];
  for (let n = 0; n < 60; n++) rest[2] += step(n);
  return { feet: () => [...at], frame: () => { at[2] += step(k++); }, rest };
}

describe('menuFrostfire\'s settle before an aim (LATER 2494, #1091)', () => {
  it('A: the feet still moving after the walk returned (a model) -- the read returns only where they stop', async () => {
    const hook = slidingHook();
    (window as unknown as { __frontEndMatch: unknown }).__frontEndMatch = { feet: hook.feet, traversal: () => null };
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
      setTimeout(() => { hook.frame(); cb(performance.now()); }, 0);
      return 1;
    });
    const atReturn = hook.feet();
    const read = await feetStillInPage(STILL);
    expect(flatDist(atReturn, hook.rest), 'the model moves on after the walk returned').toBeGreaterThan(2);
    expect(read.still, JSON.stringify(read)).toBe(true);
    expect(flatDist(read.feet!, hook.rest), `the read's feet ${JSON.stringify(read.feet)} where they stop ${JSON.stringify(hook.rest)}`)
      .toBeLessThan(STILL.eps * STILL.frames);
  });

  it.skipIf(!MP2 || !PACK)(`B: the crate's top is read while the climb still holds the facing; the read waits for its end, and the turn takes${MP2 && PACK ? '' : ` (${FIXTURES_ABSENT})`}`, async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    const sim = simClipsFromBytes(PACK!, fixture('RUN/READERC.ZAR'));
    const { fly, mode } = walkOn(map.ground!, LANE_X, 100 + 15.4, LANE_Z, (m) => m.useTraversal((w, g) => {
      const t = new Traversal(w.grid, groundPolygons(g));
      t.setClips(sim.clips, sim.table);
      w.actionRoots = sim.roots;
      return t;
    }));
    const moves = (): Traversal => mode.traversal() as Traversal;
    expect(mode.feet()![1]).toBeCloseTo(100, 3);
    // The spec: the stick forward until the climb is offered, let go, Cross.
    for (let i = 0; i < 240 && moves().climbPrompt() === null; i++) mode.walkFor(TICK, RUN);
    expect(moves().climbPrompt(), 'the climb offered in the spec\'s lane').not.toBeNull();
    for (let i = 0; i < 6; i++) mode.frame(TICK);
    expect(mode.action()).toBe(true);
    // The spec's poll (`toBeCloseTo(111.85, 1)`): frames until the feet read the top.
    for (let i = 0; i < 600 && Math.abs(mode.feet()![1] - TOP) >= 0.05; i++) mode.frame(TICK);
    expect(mode.feet()![1]).toBeCloseTo(TOP, 1);
    // THE RACE: the move still runs and holds the facing, so the hook's turn (`turnTo`'s last write) is undone at once.
    expect(moves().state().kind, 'the climb still runs as the feet read the top').toBe('climb');
    const held = moves().yaw();
    expect(held, 'and holds the facing').not.toBeNull();
    mode.setCamera({ yaw: 180 }, true);
    expect(Math.abs(shortTurn(fly.pose().yaw, held!)), 'a turn inside the move: the camera put back on the hold').toBeLessThan(1e-6);
    // THE CURE: the read waits for the move's end and the feet at rest; the turn then takes.
    page(mode);
    const read = await feetStillInPage({ ...STILL, moveEnded: true });
    expect(read.still, JSON.stringify(read)).toBe(true);
    expect(read.move).toBe('none');
    expect(moves().yaw()).toBeNull();
    mode.setCamera({ yaw: 180 }, true);
    for (let i = 0; i < 30; i++) mode.frame(TICK);
    expect(Math.abs(shortTurn(fly.pose().yaw, 180)), 'the turn off the crate took').toBeLessThan(1e-6);
    expect(read.feet![1]).toBeCloseTo(TOP, 1);
  });

  it.skipIf(!MP2)(`B: straight back off the crate may press into the taller one beside it; at the spec's facing every place on the top goes off${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB'), grid = groundGrid(map.ground!), polys = groundPolygons(map.ground!);
    /** Whether the stick held forward at `yaw` for 10 s takes the body from (x, z) on the top to the floor; null: no stand there. */
    const goesOff = (x: number, z: number, yaw: number): boolean | null => {
      const w = new Walker(grid);
      w.driver = new Traversal(grid, polys);
      if (!w.place(x, TOP + 3, z) || Math.abs(w.state.y - TOP) > 0.1) return null;
      w.state.yaw = yaw;
      for (let i = 0; i < 600; i++) {
        w.tick(RUN);
        if (w.state.y < 105) return true;
      }
      return false;
    };
    // The climb ends at x 937.63, z 775.66: from there it goes off, from 1.7 further in at the same x it does not. The second is
    // today's behaviour, not known to be the original's (LATER 3381): a cure of the movement turns it red, and then it goes.
    expect([goesOff(937.63, 775.66, 180), goesOff(937.63, 774, 180)]).toEqual([true, false]);
    expect([-0.5, 0, 0.5].map((off) => goesOff(937.63, 775.66, CRATE_OFF_YAW + off))).toEqual([true, true, true]);
    const stood: string[] = [];
    let places = 0;
    for (const off of [-5, 0, 5]) for (let x = 924; x <= 940; x += 2) for (let z = 762; z <= 777; z += 2.5) {
      const r = goesOff(x, z, CRATE_OFF_YAW + off);
      if (r === null) continue;
      places++;
      if (!r) stood.push(`${x}, ${z} at ${CRATE_OFF_YAW + off}`);
    }
    expect(places).toBeGreaterThan(150);
    expect(stood).toEqual([]);
  });
});
