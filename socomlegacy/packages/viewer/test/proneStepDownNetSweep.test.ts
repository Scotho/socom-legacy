// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { Stance, WalkInput } from '../src/mover';
import { closeAll, riseRun, STILL, Twin, underTheTop } from './helpers/netTwin';
import { turn } from './support/equalInTurns';

/**
 * The third delta of 8abc30cf08, B1 (a browser adaptation, OT.R27: the room's correction of the page's prediction; the
 * room is never told of it). Through a REAL NetClient and WalkMode against a twin room mover: the room holds its body
 * still on a top while the page went under it. Before the root fix the walk's own floor pick took a spread rise back
 * at every frame end, so a band of tops just under each stance's probe reach never converged (prone 4-4.5 u, crouched
 * 9-9.5, standing 17-17.5; the reviewer's 20 of 273 runs and 4 of 300). With the walk told the pending correction it
 * holds the feet while a rise to a floor above pends, so every run reaches the room's height and stays. N_HOLD: no run
 * holds the feet longer than a spread's six installments plus the client's next snapshot (two ticks).
 */

const N_HOLD = 8;
afterEach(() => closeAll());

describe('B1: the rise sweeps, a real client against a twin room (0 never)', () => {
  it('the edge sweep: tops in 0.5 u steps around each stance\'s reach, acks 0-12 behind, 300 ticks: 273 runs, every one reaches the room and no hold outlasts N_HOLD', async () => {
    const tops: Array<[Stance, number[]]> = [['prone', [3, 3.5, 4, 4.5, 5, 5.5, 6]], ['crouch', [7, 8, 8.5, 9, 9.5, 10, 11]], ['stand', [15, 16, 16.5, 17, 17.5, 18, 19]]];
    let runs = 0;
    const never: string[] = [], long: string[] = [];
    for (const [stance, hs] of tops) for (const H of hs) for (let lag = 0; lag <= 12; lag++) {
      await turn();                                                // LATER 2631: the worker answers between runs
      const r = riseRun(underTheTop(H, stance), H, stance, lag, 300);
      runs++;
      if (r.reached < 0) never.push(`${stance} ${H} lag ${lag} (end y ${r.endY.toFixed(2)})`);
      if (r.longestHold > N_HOLD) long.push(`${stance} ${H} lag ${lag}: ${r.longestHold}`);
      closeAll();
    }
    expect(runs).toBe(273);
    expect(never, 'never at the room\'s height').toEqual([]);
    expect(long, `holds longer than ${N_HOLD} ticks`).toEqual([]);
  }, 1_200_000);

  it('the integer sweep: tops 1-20 u, three stances, acks 0/3/6/9/12, 300 ticks: 300 runs, every one reaches the room', async () => {
    let runs = 0;
    const never: string[] = [], long: string[] = [];
    for (const stance of ['prone', 'crouch', 'stand'] as Stance[]) for (let H = 1; H <= 20; H++) for (const lag of [0, 3, 6, 9, 12]) {
      await turn();                                                // LATER 2631: the worker answers between runs
      const r = riseRun(underTheTop(H, stance), H, stance, lag, 300);
      runs++;
      if (r.reached < 0) never.push(`${stance} ${H} lag ${lag} (end y ${r.endY.toFixed(2)})`);
      if (r.longestHold > N_HOLD) long.push(`${stance} ${H} lag ${lag}: ${r.longestHold}`);
      closeAll();
    }
    expect(runs).toBe(300);
    expect(never).toEqual([]);
    expect(long).toEqual([]);
  }, 1_200_000);
});

describe('B1: converged and stays (tops 5, 12, 20; three stances; acks 0, 6, 12)', () => {
  it('300 idle ticks at the room\'s height, then strafing 120 and walking off the top 180: page and room agree', async () => {
    const RIGHT: WalkInput = { forward: 0, right: 0.6, boost: false };
    const OFF: WalkInput = { forward: -1, right: 0, boost: false };   // facing -z: backwards is +z, off the top's far side
    const bad: string[] = [];
    for (const H of [5, 12, 20]) for (const stance of ['prone', 'crouch', 'stand'] as Stance[]) for (const lag of [0, 6, 12]) {
      await turn();                                                // LATER 2631: the worker answers between runs
      const p = underTheTop(H, stance, 40);
      const r = riseRun(p, H, stance, lag, 60);
      if (r.reached < 0) { bad.push(`${stance} ${H} lag ${lag}: never`); closeAll(); continue; }
      const twin: Twin = r.twin;
      let last = p.sent(), lowest = Infinity, gap = 0, airP = 0, airR = 0;
      const step = (input: WalkInput, n: number, track: boolean): void => {
        for (let i = 0; i < n; i++) {
          p.setWish(input);
          if (i % 2 === 0) { const a = Math.max(0, p.sent() - lag); p.snap(a, twin.pos(a)); }
          p.walk.frame(1 / 60);
          twin.follow(last, p.sent(), input); last = p.sent();
          if (!track) { lowest = Math.min(lowest, p.w().state.y); continue; }
          if (p.w().airborne) airP++;
          if (twin.r.airborne) airR++;
        }
      };
      step(STILL, 300, false);
      if (lowest < H - 0.05) bad.push(`${stance} ${H} lag ${lag}: idle lowest ${lowest.toFixed(3)}`);
      step(RIGHT, 120, true);
      step(OFF, 180, true);
      step(STILL, 60, true);
      gap = Math.hypot(p.w().state.x - twin.r.state.x, p.w().state.y - twin.r.state.y, p.w().state.z - twin.r.state.z);
      if (gap > 1.5) bad.push(`${stance} ${H} lag ${lag}: page ${gap.toFixed(2)} u from the room at the end`);
      if (Math.abs(airP - airR) > 2) bad.push(`${stance} ${H} lag ${lag}: airborne page ${airP} room ${airR}`);   // a frame's phase apart at most
      closeAll();
    }
    expect(bad).toEqual([]);
  }, 1_200_000);
});

describe('the limit cycle (the hub run at fc7629e346): a rise the walk takes itself is not laid again', () => {
  it('stand 5 and crouch 12, the room\'s acks 12 behind: after the page reaches the room, no height correction above 0.02 u for 300 ticks', async () => {
    const bad: string[] = [];
    for (const [H, stance] of [[5, 'stand'], [12, 'crouch']] as const) {
      const lag = 12;
      await turn();                                                // LATER 2631: the worker answers between runs
      const p = underTheTop(H, stance, 40);
      const r = riseRun(p, H, stance, lag, 60);
      if (r.reached < 0) { bad.push(`${stance} ${H}: never reached`); closeAll(); continue; }
      const twin: Twin = r.twin;
      let last = p.sent(), most = 0, count = 0;
      for (let i = 0; i < 300; i++) {
        if (i % 2 === 0) {
          const before = p.pending().c[1];
          const a = Math.max(0, p.sent() - lag);
          p.snap(a, twin.pos(a));
          const e = p.pending().c[1] - before;                   // a correction heard is merged into the one being spread
          if (Math.abs(e) > 0.02) { count++; most = Math.max(most, Math.abs(e)); }
        }
        p.walk.frame(1 / 60);
        twin.follow(last, p.sent(), STILL); last = p.sent();
      }
      if (count > 0) bad.push(`${stance} ${H}: ${count} height corrections above 0.02 u, the largest ${most.toFixed(3)} u`);
      closeAll();
    }
    expect(bad).toEqual([]);
  }, 300_000);
});
