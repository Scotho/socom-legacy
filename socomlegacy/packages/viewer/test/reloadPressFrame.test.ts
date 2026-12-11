// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { DEFAULT_RIFLE, GAME_FRAME_DT, readKitTable, type WeaponRecord } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { RELOAD_DELAY_DEFAULT, reloadDelayOf } from '../src/firearms';
import { Fire, type FireEvent } from '../src/fire';

/**
 * LATER 1743 (W5 batch 7 #57; reading, pending review): at r0004, R arms the kit timer `+0x820` in CSealCtrl::PreTick
 * (`FUN_0059a6e0` D4:L494403-494406 -> `FUN_005ca780`). That is reached from CZSealBody::PreTick (`FUN_00557080`
 * D4:L457230, vtable `+0xc`) in the scheduler's pre-tick pass (priority 1.0, D4:L55738), before CZKit::Tick (`FUN_005c7ce0`
 * D4:L518305-518325, from CZSealBody::PrePostTick `FUN_00555800` D4:L456595-456598) in the post-tick pass (priority 6.0,
 * D4:L55745). So the frame that READS the press is the timer's first run-down and has no fire tick.
 *
 * On the page a press is taken at page time, between kit steps. The first pad read that can see it is the next kit step
 * (`padStep` in `Fire.update`: a pull's first read, pad state 1, is the first step after it; `dryBranch.test.ts`), so
 * that step is the press's frame: its first run-down, with no fire tick. That is the port's code path today
 * (`RELOAD_PRESS_FRAME_READING`'s `'next'` branch: no run-down at the press). A run-down at the press itself (the
 * `'same'` branch, `kitTimerStep(0)` in `pressReload`) would come before any read of R could see it: every reload one game
 * frame short, and the frame in progress would have run its fire tick yet lost its fire-timer run-down (`frameTimed`).
 */

/** The kit timer's run-downs for `s` seconds: float32 frames until below 0 (`FUN_005c7ce0`, the twin of D:L476550-476560). */
const kitFrames = (s: number): number => {
  const f = Math.fround, dt = f(GAME_FRAME_DT);
  let left = f(s), n = 0;
  do { left = f(left - dt); n++; } while (!(left < 0));
  return n;
};

/** The kit step after the press (on a step's boundary) that tells `reloadStart`: 1 is the press's first read; 0: at the press. */
function stepsToStart(record: WeaponRecord): number {
  const fire = new Fire({ grid: () => null, aim: () => ({ eye: [0, 20, 0], far: [0, 20, -1000] }) }, record, undefined, () => 0.5);
  let steps = 0, at = -1;
  fire.subscribe((e: FireEvent) => { if (e.type === 'reloadStart' && at < 0) at = steps; });
  fire.update(3 * GAME_FRAME_DT);                                   // three steps run: the press after the last, before the next
  expect(fire.reload()).toBe(true);
  for (let i = 0; i < 200 && at < 0; i++) { steps++; fire.update(GAME_FRAME_DT); }
  return at;
}

describe("LATER 1743: the reload press's frame is the first kit step that reads it (r0004 pre-tick 1.0 before post-tick 6.0)", () => {
  it.each([[RELOAD_DELAY_DEFAULT], [0.25], [0.5], [1], [1.5]])("a %f s ReloadDelay begins on its last run-down, the press's read step the first", (delay) => {
    expect(stepsToStart({ ...DEFAULT_RIFLE, reloadDelay: delay })).toBe(kitFrames(delay));
  });

  it('0.01 s lands on the press\'s read step, never at the press; 0.5 s on the 15th step, 1 s on the 30th', () => {
    expect([kitFrames(RELOAD_DELAY_DEFAULT), kitFrames(0.5), kitFrames(1)]).toEqual([1, 15, 30]);
    expect(stepsToStart({ ...DEFAULT_RIFLE, reloadDelay: RELOAD_DELAY_DEFAULT })).toBe(1);
    expect(stepsToStart({ ...DEFAULT_RIFLE, reloadDelay: 0.5 })).toBe(15);
    expect(stepsToStart({ ...DEFAULT_RIFLE, reloadDelay: 1 })).toBe(30);
  });
});

const zweapon = fixture('RUN/ZWEAPON.ZAR');
describe.skipIf(zweapon === null)(`LATER 1743 over every firearm record off the disc (ZWEAPON.ZAR zweapon.rdr ReloadDelay)${zweapon ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("each record's reload begins on its ReloadDelay's last run-down, counting the press's read step as the first", () => {
    const records = [...readKitTable(zweapon!).records.values()];
    expect(records.length).toBeGreaterThan(0);
    const seen = new Set<number>();
    for (const record of records) {
      const delay = reloadDelayOf(record);
      if (seen.has(delay)) continue;                                 // one run per distinct delay
      seen.add(delay);
      expect([record.name, stepsToStart(record)]).toEqual([record.name, kitFrames(delay)]);
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});
