import { describe, expect, it } from 'vitest';
import { buildGrid, DEFAULT_RIFLE, ITEM, type Grid, type KitRound, type WeaponRecord, type WorldPoly } from '@s2u/scene';
import { Fire, type FireEvent, type FireSource } from '../src/fire';
import { Walker } from '../src/mover';
import { MagazineRing } from '../src/magazines';
import { Traversal } from '../src/traversal';

/**
 * HS-059 part 1 (H506: "a bolt or pump shot, or a shotgun reload, drops the player out of a held lean and back in";
 * research 86 s4.1 and s7.2, `PEEK_HOLD_CONTINUES_READING`; reading, pending review; r0004 only -- r0001's PreTick has no
 * such gate). r0004's PreTick (FUN_0059a6e0 D4:L494367-494399) resets the lean request to 2 each frame and writes a side only
 * while IsReloading answers 0; the peek's update (FUN_005829f0 D4:L480974-480991) then pops a held lean while the lean clip
 * is still on top -- so under the kit's timer (FUN_005c98d0 D4:L519157-519163), before a reload's or a pump's clip is pushed.
 * A shot arms that timer after the frame's countdown (FUN_005ca780 D4:L521393-521414 after D4:L518305-518325), so the next
 * frame's PreTick sees even the 870's 0.01 s; R arms it before the countdown (D4:L494403-494407), so a 0.01 s `ReloadDelay`
 * is spent unseen and the lean is kept. The page's half: the real `Fire`, `Walker` and `Traversal`, wired as `./matchFirearm`
 * wires them. Unit-test evidence only.
 */
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]),
};
const grid: Grid = buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [], [], [FLOOR],
  [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }]);
const STILL = { forward: 0, right: 0, boost: false };
/** The records' keys the rule reads, as the disc has them (`packages/scene/test/golden/arsenal-items.json`). */
const gun = (over: Partial<WeaponRecord>): WeaponRecord => ({ ...DEFAULT_RIFLE, fireModes: [1], maxFireMode: 1, ...over });
const M40A1 = gun({ name: 'M40A1', id: 102, reloadDelay: 0.01, reloadAfterShot: true, reloadDelayAfterShot: 0.5 });
const M870 = gun({ name: '870', id: 84, reloadDelay: 1, reloadAfterShot: true, reloadDelayAfterShot: 0.01 });
const SPAS = gun({ name: 'Spas 12', id: 81, reloadDelay: 0.5, reloadAfterShot: false, reloadDelayAfterShot: 0.01 });
const M87ELR = gun({ name: 'M87ELR', id: 103, reloadDelay: 0.01, reloadAfterShot: true, reloadDelayAfterShot: 0.5 });
const JACKHAMMER = gun({ name: 'JACKHAMMER', id: 83, reloadDelay: 0.5, reloadAfterShot: false });

/** The page's frame: the walk's ticks, then the firearm's update (`ticks` a frame: 1 at 60 fps, 2 at 30). */
function page(record: WeaponRecord, ticks = 1, clip = 0.6, online = false) {
  const w = new Walker(grid), t = new Traversal(grid, [FLOOR]);
  w.driver = t;
  w.place(0, 10, 0);
  let taps = 0;
  const events: FireEvent['type'][] = [];
  const source: FireSource = {
    grid: () => grid, aim: () => ({ eye: [0, 20, 0], far: [0, 20, -1000] }), reloadSeconds: () => clip, reloadCounted: () => true,
    command: () => taps,
  };
  const fire = new Fire(source, record, undefined, () => 0.5);
  fire.subscribe((e) => events.push(e.type));
  // Online: the press window the page's net hands back, in commands (`net/firearmWire`), a game frame short of the timer.
  if (online) fire.subscribe((e) => { if (e.type === 'reloadPress') fire.setPressWindow(taps + Math.round(e.seconds * 60)); });
  w.reloading = () => fire.isReloading(taps + 1);
  w.kitTimer = () => fire.kitTimer(taps + 1);
  const seen: number[] = [];
  const frame = (n = 1, t2 = ticks): void => {
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < t2; k++) { w.tick(STILL); taps++; seen.push(t.peeking()); }
      fire.update(t2 / 60);
    }
  };
  t.lean(1);
  frame(20);
  expect(t.peeking()).toBe(1);
  seen.length = 0;
  return { fire, frame, seen, events, t, w };
}
/** The M4A1-M203 in its round mode (171, 0.5 s after the shot), leaning. */
function launcher(): ReturnType<typeof page> {
  const round = { id: 171, record: { ...DEFAULT_RIFLE, name: 'M203 HE', muzzleVelocity: 760 }, fireWait: 0.5, reloadAfterShot: true, reloadDelayAfterShot: 0.5 } as unknown as KitRound;
  const gl = page(gun({ id: ITEM.M4_203 }));
  gl.fire.setRound({ id: 171, round, ring: new MagazineRing(6, 1) });
  return gl;
}
/** Out, then back in once: the ticks kept, out and back. */
function outAndBack(seen: readonly number[]): { kept: number; out: number } {
  const from = seen.indexOf(0);
  expect(from, 'the lean dropped').toBeGreaterThanOrEqual(0);
  const back = seen.indexOf(1, from);
  expect(back, 'the held key leans again').toBeGreaterThan(from);
  expect(seen.slice(back).every((v) => v === 1), 'and stays').toBe(true);
  return { kept: from, out: back - from };
}

describe('HS-059 part 1: a held lean ends under the kit timer and comes back once timer and clip are over (the page)', () => {
  for (const ticks of [1, 2]) {
    const at = `${60 / ticks} fps`;
    for (const [record, timer] of [[M40A1, 0.5], [M87ELR, 0.5], [M870, 0.01]] as const) {
      it(`a shot of the ${record.name}, ${at}: out on the tick after the round, back after the ${timer} s timer and the clip`, () => {
        const p = page(record, ticks);
        p.fire.pull();
        while (!p.events.includes('round')) p.frame();
        const shot = p.seen.length;
        p.fire.release();
        p.frame(120);
        const { kept, out } = outAndBack(p.seen);
        expect(kept, 'the first tick after the round').toBe(shot);
        expect(Math.abs(out - (timer + 0.6) * 60)).toBeLessThanOrEqual(1 + 2 * ticks);
      });
    }
    for (const record of [SPAS, JACKHAMMER]) it(`R on the ${record.name}, ${at}: out on the tick after R, back after the 0.5 s delay and the clip, offline and online`, () => {
      for (const online of [false, true]) {
        const p = page(record, ticks, 0.6, online);
        expect(p.fire.reload()).toBe(true);
        p.frame(120);
        const { kept, out } = outAndBack(p.seen);
        expect(kept).toBe(0);
        expect(Math.abs(out - 1.1 * 60)).toBeLessThanOrEqual(1 + 2 * ticks);
      }
    });
    it(`kept, ${at}: R and a shot of the M4A1, R on the M40A1 (a 0.01 s ReloadDelay is spent in its own frame)`, () => {
      for (const [record, act] of [[DEFAULT_RIFLE, 'R'], [DEFAULT_RIFLE, 'shot'], [M40A1, 'R']] as const) {
        const p = page(record, ticks);
        if (act === 'R') expect(p.fire.reload()).toBe(true); else p.fire.shoot();
        p.frame(150);
        expect(p.events).toContain(act === 'R' ? 'reloadStart' : 'round');
        expect(p.seen.every((v) => v === 1), `${record.name} ${act}`).toBe(true);
      }
    });
  }

  it("the 870's timer spent in the round's own page frame (a slow one, two game frames) still counts for the next tick, and only for the commands after the round", () => {
    const p = page(M870, 2);
    p.fire.pull();
    p.frame();                                                     // the trigger's first read
    expect(p.events).not.toContain('round');
    p.frame(1, 4);                                                 // a slow frame: the round on its first step, the timer's end on its second
    p.fire.release();
    expect(p.events, 'the timer ran out in the same update').toContain('afterShot');
    const at = p.seen.length + 40;                                 // the walk's commands so far (`page` ran 20 frames of two)
    expect([at - 1, at, at + 1, at + 2].map((cmd) => p.fire.kitTimer(cmd))).toEqual([false, false, true, false]);
    p.frame(1);
    expect(p.seen.slice(-2)).toEqual([0, 0]);
  });

  it("a turret's take refused hands the timer back, and with it the lean's end: a covered shot's and a long delay's, not a 0.01 s delay's nor a launched round's", () => {
    const back = (p: ReturnType<typeof page>): boolean => { p.fire.mountTake(); expect(p.fire.kitTimer(1e6)).toBe(false); p.fire.mountUntake(); return p.fire.kitTimer(1e6); };
    const bolt = page(M40A1);
    bolt.fire.pull();
    while (!bolt.events.includes('round')) bolt.frame();
    expect(back(bolt)).toBe(true);
    const long = page(SPAS);
    long.fire.reload();
    expect(back(long)).toBe(true);
    const short = page(DEFAULT_RIFLE);
    short.fire.reload();
    expect(back(short)).toBe(false);
    const gl = launcher();
    gl.fire.pull();
    while (!gl.events.includes('launch')) gl.frame();
    expect(back(gl)).toBe(false);
  });

  it('a new map or kit ends it: `reset` and a weapon taken in the hand', () => {
    for (const end of [(f: Fire) => f.reset(), (f: Fire) => f.setWeapon(DEFAULT_RIFLE)]) {
      const p = page(SPAS);
      p.fire.reload();
      expect(p.fire.kitTimer(1e6)).toBe(true);
      end(p.fire);
      expect(p.fire.kitTimer(1e6)).toBe(false);
    }
  });

  it("a shotgun's last shell: its later pellets arm the ReloadDelay (D4:L521367-521391), a shotgun reload: out, then back", () => {
    const p = page({ ...M870, magazine: 1, mags: 3, pellets: 4 });
    p.fire.shoot();
    p.frame(200);
    expect(p.events).toContain('reloadStart');
    expect(Math.abs(outAndBack(p.seen).out - 1.6 * 60)).toBeLessThanOrEqual(3);
  });

  it("kept: an ordinary gun's last round, which arms no timer (the count asked before the spend: D4:L517307, D4:L517325, D4:L521367); and a launched round, whose timer is a reading not built (research 86 s4.1)", () => {
    const last = page(gun({ magazine: 1, mags: 3 }));
    last.fire.shoot();
    last.frame(10);
    last.fire.pull();                                              // the dry pull
    last.frame(200);
    expect(last.events).toContain('reloadStart');                  // the dry branch's reload
    expect(last.seen.every((v) => v === 1)).toBe(true);
    const gl = launcher();
    gl.fire.pull(); gl.frame(6); gl.fire.release(); gl.frame(100);
    expect(gl.events).toContain('launch');
    expect(gl.events).toContain('afterShot');
    expect(gl.seen.every((v) => v === 1)).toBe(true);
  });

  it('a toss over the lean: the lean clip is not on top, so nothing is popped (D4:L480985-480991)', () => {
    const p = page(M40A1);
    let timer = false;
    p.w.reloading = () => timer;
    p.w.kitTimer = () => timer;
    p.w.hold('seal_toss_rlean', 1);
    timer = true;
    p.frame(5);
    expect(p.w.holding).not.toBeNull();
    expect(p.seen.every((v) => v === 1)).toBe(true);
  });
});
