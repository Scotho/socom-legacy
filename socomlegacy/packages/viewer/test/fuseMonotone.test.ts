// test/fuseMonotone.test.ts -- FUSE-MONOTONE (a browser adaptation, the port's own display rule; reviewed as guarded):
// the page shows an ESTIMATE of the room's exact fuse (the room detonates at its own tick, `match/src/bomb.ts`), and the
// figure it hands the HUD (`BombPage.defuseTimer`, drawn floored to whole seconds by `hudLayout` `timerText`) does not
// draw that estimate's SMALL backward steps under one plant (one `detonateTick`; `FUSE_HOLD_MAX_S_ADAPTATION`). The page
// reckons the room's tick from the newest snapshot and the time since it came (`NetClient.serverTick`), so a late
// snapshot steps the estimate back a few ms; measured on a local link (one of ten two-client records): the drawn fuse
// read 27, 26, 27, 26 for a frame each, the raw figure 26.9994 then 27.0029. A larger step back is a real correction,
// shown at once.
import { describe, expect, it, vi } from 'vitest';
import { BombPage, FUSE_HOLD_MAX_S_ADAPTATION, type BombHud } from '../src/bombPage';
import { BOMB_STATE, type BombWire } from '../src/net/objective';
import { TICK_HZ, type ServerEvent } from '../src/net/protocol';

/** The fuse's tick: a plant at tick 1000 with the room's 30 s fuse (the figure here is the page's, not the room's). */
const D = 1000 + 30 * TICK_HZ;
const ground: BombWire = { state: BOMB_STATE.ground, pos: [0, 0, 0], carrier: null, planter: null, plantingTeam: null, defuser: null, detonateTick: null, pickupAfterTick: 0 };
const planted = (detonateTick: number): BombWire =>
  ({ ...ground, state: BOMB_STATE.planted, pos: [310, 0, 300], planter: 2, plantingTeam: 'seal', detonateTick });

/** A spectator page on a stub client: the welcome (in play, the bomb on the ground), its tick set by the test. */
function page() {
  const listeners = new Set<(ev: ServerEvent) => void>();
  const client = { on: (l: (ev: ServerEvent) => void) => { listeners.add(l); return () => listeners.delete(l); } };
  const emit = (ev: ServerEvent): void => { for (const l of listeners) l(ev); };
  const me = { tick: 1000 };
  const hud = { setExtraMarks: vi.fn(), setDefuseTimer: vi.fn(), setHoldBar: vi.fn(), postMessage: vi.fn() } as unknown as BombHud & { setDefuseTimer: ReturnType<typeof vi.fn> };
  const bomb = new BombPage(client, {
    id: () => null, team: () => null, alive: () => false, feet: () => null, actions: () => [], look: () => null,
    serverTick: () => me.tick,
  }, { hud });
  const welcome = (objective: BombWire): ServerEvent => ({
    type: 'welcome', id: 2, version: 11, map: 'MP72', tick: Math.floor(me.tick), role: 'player', team: 'seal', queue: 0, name: 'S', players: [],
    rules: 'classic', round: 1, rounds: 11, ghost: false, env: { revision: 0, epoch: 1, states: [] }, epoch: 1, startTick: 900, objective,
  });
  emit(welcome(ground));
  /** The page's tick set to `seconds` of raw fuse left under `d`, and one HUD frame: the figure the HUD is handed. */
  const frameAt = (seconds: number, d = D): number | null => {
    me.tick = d - seconds * TICK_HZ;
    bomb.hudFrame();
    return hud.setDefuseTimer.mock.calls.at(-1)?.[0] as number | null;
  };
  return { bomb, emit, me, hud, welcome, frameAt };
}

/** A seeded generator (mulberry32): the same jitter every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('FUSE-MONOTONE: the fuse figure handed to the HUD never rises under one plant (a browser adaptation)', () => {
  it('the measured sequence: an estimate stepping back 0.0035 s across the 27 s boundary never shows 27 again after 26', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    // raw figures: the step back at the boundary as measured (26.9994 then 27.0029), then on down
    const raw = [27.4, 27.1, 26.9994, 27.0029, 26.98, 26.9995, 26.5, 26.0012, 25.9991, 26.0018, 25.7];
    const shown = raw.map((s) => p.frameAt(s)!);
    const floored = shown.map((s) => Math.floor(s));
    expect(floored).toEqual([27, 27, 26, 26, 26, 26, 26, 26, 25, 25, 25]);
    for (let i = 1; i < shown.length; i++) expect(shown[i]!, `frame ${i}`).toBeLessThanOrEqual(shown[i - 1]!);
    // the figure is the fresh one whenever the estimate runs on (no lag added): 26.98 and 25.7 exactly
    expect(shown[4]).toBeCloseTo(26.98, 9);
    expect(shown[10]).toBeCloseTo(25.7, 9);
    // the page's own reader agrees with what the HUD was handed
    expect(p.bomb.defuseTimer()).toBeCloseTo(25.7, 9);
  });

  it('over a seeded jitter sequence (snapshots 0 to 60 ms late) the raw estimate steps back, the figure handed out never rises', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    const rand = seeded(0x5eed);
    // snapshots every 2 room ticks from the plant on, each delivered 0-60 ms late; the page's estimate is the newest
    // arrived snapshot's tick plus the time since its arrival (`NetClient.serverTick`'s rule)
    const snaps: { tick: number; at: number }[] = [];
    for (let tick = 1000; tick <= D; tick += 2) snaps.push({ tick, at: (tick - 1000) / TICK_HZ + rand() * 0.06 });
    const frame = 1 / 60;
    let rawPrev = Infinity, stepsBack = 0, shownPrev = Infinity;
    for (let t = 0.07; t < 29.9; t += frame) {
      let newest: { tick: number; at: number } | null = null;
      for (const s of snaps) if (s.at <= t && (!newest || s.tick > newest.tick)) newest = s;
      if (!newest) continue;
      const est = newest.tick + (t - newest.at) * TICK_HZ;
      const raw = (D - est) / TICK_HZ;
      if (raw > rawPrev) stepsBack++;
      rawPrev = raw;
      const shown = p.frameAt(raw)!;
      expect(shown, `t ${t.toFixed(3)}`).toBeLessThanOrEqual(shownPrev);
      expect(shown, `t ${t.toFixed(3)}: never above the fresh figure`).toBeLessThanOrEqual(raw + 1e-9);
      shownPrev = shown;
    }
    expect(stepsBack, 'the jitter is real: the raw estimate stepped back').toBeGreaterThan(10);
    expect(shownPrev).toBeLessThan(0.2);
  });

  it('a new plant resets it: a different detonateTick shows its own higher figure', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    expect(p.frameAt(10)).toBeCloseTo(10, 9);
    // a new plant under another fuse tick, with no state between (the next round seen late): its own figure
    const D2 = D + 100 * TICK_HZ;
    p.emit({ type: 'bomb', ...planted(D2) });
    expect(p.frameAt(29.5, D2)).toBeCloseTo(29.5, 9);
    expect(p.frameAt(29.4, D2)).toBeCloseTo(29.4, 9);
  });

  it('defused and detonated clear it: null handed out, and the next plant shows its higher figure', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    expect(p.frameAt(12)).toBeCloseTo(12, 9);
    p.emit({ type: 'bomb', ...planted(D), state: BOMB_STATE.defused, defuser: 1 });
    expect(p.bomb.defuseTimer()).toBeNull();
    // the next round: the bomb reset, a round start, a new plant
    p.emit({ type: 'bomb', ...ground, state: BOMB_STATE.reset });
    p.emit({ type: 'roundStart', round: 2, seconds: 600, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 1, startTick: D + 600 });
    const D2 = D + 2000;
    p.emit({ type: 'bomb', ...planted(D2) });
    expect(p.frameAt(28, D2)).toBeCloseTo(28, 9);
    p.emit({ type: 'bomb', ...planted(D2), state: BOMB_STATE.detonated });
    p.bomb.hudFrame();                                     // decided: the frame hands null without reading the figure
    expect(p.hud.setDefuseTimer.mock.calls.at(-1)?.[0]).toBeNull();
    // even a plant under the same fuse tick after the bomb left the planted state starts afresh
    p.emit({ type: 'bomb', ...ground, state: BOMB_STATE.reset });
    p.emit({ type: 'roundStart', round: 3, seconds: 600, wins: { seal: 1, terrorist: 1 }, rounds: 11, epoch: 1, startTick: D2 });
    p.emit({ type: 'bomb', ...planted(D2) });
    expect(p.frameAt(29, D2)).toBeCloseTo(29, 9);
  });

  it('a held figure stays constant while the estimate stands still, and resumes counting down from it', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    const held = p.frameAt(20.5)!;
    for (let i = 0; i < 90; i++) { p.bomb.hudFrame(); expect(p.hud.setDefuseTimer.mock.calls.at(-1)?.[0]).toBe(held); }
    expect(p.frameAt(20.4)).toBeCloseTo(20.4, 9);
    expect(p.frameAt(19.9)).toBeCloseTo(19.9, 9);
    // LATER 152: a defuse gives the slot back (null); the held round clock is the page round clock, not this figure
    p.emit({ type: 'bomb', ...planted(D), state: BOMB_STATE.defused, defuser: 1 });
    p.bomb.hudFrame();
    expect(p.hud.setDefuseTimer.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it('a replay seek back (its welcome at the earlier tick, the same plant) shows the earlier higher figure', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    expect(p.frameAt(10)).toBeCloseTo(10, 9);
    // `ReplayClient.seekTo`: the clock moved back, then the folded welcome at the target carries the planted bomb
    p.me.tick = D - 25 * TICK_HZ;
    p.emit(p.welcome(planted(D)));
    p.bomb.hudFrame();
    expect(p.hud.setDefuseTimer.mock.calls.at(-1)?.[0]).toBeCloseTo(25, 9);
    expect(p.frameAt(24)).toBeCloseTo(24, 9);
  });
});

describe('FUSE-MONOTONE review fold: the hold is bounded to the small backward step it was written for', () => {
  it('FUSE_HOLD_MAX_S_ADAPTATION lies between one room tick and 0.25 s, above the measured flick and the snapshot jitter', () => {
    expect(FUSE_HOLD_MAX_S_ADAPTATION).toBe(0.1);
    expect(FUSE_HOLD_MAX_S_ADAPTATION).toBeGreaterThan(1 / TICK_HZ);
    expect(FUSE_HOLD_MAX_S_ADAPTATION).toBeLessThan(0.25);
    expect(FUSE_HOLD_MAX_S_ADAPTATION).toBeGreaterThan(0.004);     // the measured flick: 0.001 to 0.004 s
    expect(FUSE_HOLD_MAX_S_ADAPTATION).toBeGreaterThan(0.06);      // the jitter sequence above: snapshots 0 to 60 ms late
  });

  it('a backward step just under the threshold is held; just over it is shown', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    expect(p.frameAt(10)).toBeCloseTo(10, 9);
    expect(p.frameAt(10 + FUSE_HOLD_MAX_S_ADAPTATION - 0.001)).toBeCloseTo(10, 9);
    expect(p.frameAt(10 + FUSE_HOLD_MAX_S_ADAPTATION + 0.001)).toBeCloseTo(10 + FUSE_HOLD_MAX_S_ADAPTATION + 0.001, 9);
    expect(p.frameAt(10.05)).toBeCloseTo(10.05, 9);                // and counts on from the figure it took
  });

  it('an estimate 1.5 s ahead (the room stalled) then corrected: the figure steps back up once and counts on, no freeze', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    // the page ran on through a room stall: its figure 1.5 s below the room fuse
    expect(p.frameAt(20)).toBeCloseTo(20, 9);
    expect(p.frameAt(19.98)).toBeCloseTo(19.98, 9);
    // the next snapshot corrects it: shown at once, as before this rule
    const shown = [21.48, 21.46, 21.44, 21.42].map((s) => p.frameAt(s)!);
    expect(shown[0]).toBeCloseTo(21.48, 9);
    expect(shown[1]).toBeCloseTo(21.46, 9);
    expect(shown[2]).toBeCloseTo(21.44, 9);
    expect(shown[3]).toBeCloseTo(21.42, 9);
  });

  it('an estimate that reaches 0 early is not latched: the correction shows the fresh figure', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    expect(p.frameAt(0.2)).toBeCloseTo(0.2, 9);
    expect(p.frameAt(-0.3)).toBe(0);                               // the estimate past the fuse tick: 0, as before
    expect(p.frameAt(-0.2)).toBe(0);
    expect(p.frameAt(0.9)).toBeCloseTo(0.9, 9);                    // the room had not detonated: the fuse back
    expect(p.frameAt(0.88)).toBeCloseTo(0.88, 9);
  });

  it('the step back is measured on the unclamped estimate: -0.30 then +0.05 is a step of 0.35, taken', () => {
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    expect(p.frameAt(0.1)).toBeCloseTo(0.1, 9);
    expect(p.frameAt(-0.3)).toBe(0);                               // handed out clamped at 0; held unclamped at -0.30
    expect(p.frameAt(0.05)).toBeCloseTo(0.05, 9);                  // 0.05 less -0.30 is over the threshold: the correction shown
    expect(p.frameAt(0.03)).toBeCloseTo(0.03, 9);
  });

  it('an unclamped dip to -0.02 then +0.03 is a step of 0.05, under the threshold: held, shown 0', () => {
    // this one IS held: a 0.05 s step back is the small estimate flick the hold is for (snapshot jitter), so the drawn
    // fuse does not flash 0, then 0.03, then 0 again as the next estimate runs on past the fuse tick
    const p = page();
    p.emit({ type: 'bomb', ...planted(D) });
    expect(p.frameAt(0.01)).toBeCloseTo(0.01, 9);
    expect(p.frameAt(-0.02)).toBe(0);
    expect(p.frameAt(0.03)).toBe(0);
  });
});
