import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { ACTION_CLIPS, Button, groundGrid, MoverSim, packGround, playedOutCommand, TICK_HZ, Walker, type Command } from '../src/sim';

/**
 * The rifle-to-sidearm switch on L2 -- when it takes the press, how long its clip holds the body, and the presses it
 * leaves -- the port's own room mover (`MoverSim`: `FUN_00594cf0`'s press and gate, `Walker.swapWeapon` /
 * `swapRefused`, the standing swap's clip `ACTION_CLIPS.swapStand`) scored against RIFLE-RANGE-M-r0004's M2 cells and
 * RIFLE-RANGE-M2B-r0004 (measured: PCSX2 PC runs of r0004, OFFLINE, a LAN game alone on MP5; the M82A1A standing still,
 * one round, then L2 at +0.35 s and again at +0.97 s (M2) or +2.0 s (M2b) after it; M2 unscoped and scoped (view state
 * 5); blind to the port). Capture-scored; SEAT-CAPTESTS (the main controller's order, 2026-11-29). The records are
 * EXTERNAL, never in git: S2U_RIFLE_RANGE_M_RECORD (the M zip, sha256 75245fe2...af5f; RECORD.md 607fad30...88b6) and
 * S2U_RIFLE_RANGE_M2B_RECORD (the M2B zip, sha256 61fc9ff8...7a41), each the unzipped folder holding RECORD.md and
 * trials/. Without one, its half SKIPS, and a skip is not a pass.
 *
 * What is read: each switch trial's `trials/<name>.tsv.gz` from the assertion row n = -1: the frame counter `fc`, the
 * slot word K+0x824 (`slot`), the action word A+0x534 (`action`: 53 the swap, 1 at rest), the view state A+0x200
 * (`view_state`), and the pad buffer the game read (`padbuf`, P+0xe4: L2 down reads `fffe` in its first two bytes).
 *
 * What is scored, each its own test:
 * 1. the press: on every switch the slot word changes on the row the pad buffer first shows L2 -- the switch acts in
 *    the update that reads the press; the port's mover takes the swap on the command that carries it;
 * 2. the clip: the rows the action word holds 53 (a span of 37 or 38 frame-counter steps) lie within one update of the
 *    seconds of the clip the port's mover picks (`SwapPick.seconds`, over `GAME_FRAME_DT`: `swapStand`'s playback x
 *    ((n - 1) / n)^2, 1.32 x (31/32)^2 = 1.2388 s = 37.13 game frames). The clip's END is the driver's end test
 *    `swapPlayedOut` -- t / (P e) + half a game frame / (P e) > e, so it ends once t passes P e^2 less half a frame
 *    (1.2221 s) -- which predicts the 37 / 38 / 38 spans and is the port's 74 ticks (1.2333 s) exactly, not a tick short
 *    (the fresh review's F3). PINNED: the room's mover swaps 74 ticks (`playedOutCommand` 74), which reds if the
 *    half-frame term is dropped or the playback is 1.34 (75 ticks either way); the spans held to an update besides;
 * 3. the second press inside the clip (M2, +0.97 s): the slot and the action do not change and the clip is not started
 *    again -- the press asks the slot already taken. The port's mover leaves it, and its swap ends on the tick it would
 *    have without the press;
 * 4. scoped (M2s, view state 5 on every row): neither press switches; the port's mover refuses a swap pressed after a
 *    scoped command (`FUN_005c4fd0` at view state 4 and up, weighed against the view the last command left);
 * 5. the second press after the clip (M2b, +2.0 s): the slot stays the sidearm's and no clip starts -- a press of the
 *    slot in hand does nothing (seat-shadow's ruling: a same-slot no-op, not a refusal); the port's mover starts nothing.
 *
 * Not scored: M1 (one round, no switch; its bloom is the M82A1A's, not read here); the knock and sway columns of M; the
 * sidearm's raise after the clip.
 */
const M_DIR = process.env.S2U_RIFLE_RANGE_M_RECORD;
const M2B_DIR = process.env.S2U_RIFLE_RANGE_M2B_RECORD;
const has = (d: string | undefined): boolean => d !== undefined && existsSync(join(d, 'RECORD.md')) && existsSync(join(d, 'trials'));
const presentM = has(M_DIR), presentM2b = has(M2B_DIR);
if (!presentM) console.warn('rifleRangeM.capture: M SKIPPED -- S2U_RIFLE_RANGE_M_RECORD is not set to the record (RIFLE-RANGE-M-r0004)');
if (!presentM2b) console.warn('rifleRangeM.capture: M2b SKIPPED -- S2U_RIFLE_RANGE_M2B_RECORD is not set to the record (RIFLE-RANGE-M2B-r0004)');

/** The swap's action code on the action word (RECORD.md "The measured results": 53 from the slot change). */
const SWAP_ACTION = '53';

interface Row { n: number; fc: number; slot: string; action: string; view: string; l2: boolean }
interface Trial { name: string; rows: Row[] }

function readTrial(path: string, name: string): Trial {
  const lines = gunzipSync(readFileSync(path)).toString('utf8').split(/\r?\n/).filter((l) => l.length > 0 && !l.startsWith('#'));
  const header = lines[0]!.split('\t');
  const col = (h: string) => { const i = header.indexOf(h); if (i < 0) throw new Error(`${name}: no column ${h}`); return i; };
  const c = { n: col('n'), fc: col('fc'), slot: col('slot'), action: col('action'), view: col('view_state'), pad: col('padbuf') };
  const rows: Row[] = [];
  for (const l of lines.slice(1)) {
    const f = l.split('\t');
    const n = Number(f[c.n]);
    if (n < -1) continue;
    rows.push({ n, fc: Number(f[c.fc]), slot: f[c.slot]!, action: f[c.action]!, view: f[c.view]!, l2: f[c.pad]!.startsWith('fffe') });
  }
  return { name, rows };
}
const trialsIn = (dir: string, re: RegExp): Trial[] =>
  readdirSync(join(dir, 'trials')).filter((f) => re.test(f)).sort().map((f) => readTrial(join(dir, 'trials', f), f.replace(/\.tsv\.gz$/, '')));

/** The L2 presses of a trial: the first row of each run of rows whose pad buffer shows L2 down. */
const presses = (t: Trial): Row[] => t.rows.filter((r, i) => r.l2 && !(t.rows[i - 1]?.l2 ?? false));
/** The rows the action word holds the swap, and their span in frame-counter steps. */
function swapSpan(t: Trial): { first: Row; last: Row; steps: number } | null {
  const rows = t.rows.filter((r) => r.action === SWAP_ACTION);
  if (rows.length === 0) return null;
  return { first: rows[0]!, last: rows[rows.length - 1]!, steps: rows[rows.length - 1]!.fc - rows[0]!.fc + 1 };
}

// ---- the port's room mover on a flat floor -------------------------------------------------------------------------

const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
function room(): { sim: MoverSim; w: Walker; send: (over?: Partial<Command>) => void } {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const w = new Walker(groundGrid(packGround(params, [FLOOR], owners)));
  w.place(0, 20, 0);
  w.settle();
  const sim = new MoverSim(w, null);
  let seq = 0;
  const send = (over: Partial<Command> = {}): void => {
    sim.apply({ seq: ++seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: sim.weapon, ...over });
  };
  for (let i = 0; i < 30; i++) send();                           // settled, standing, the rifle in hand
  return { sim, w, send };
}
const L2 = { buttons: Button.Swap, weapon: 1 } as const;
/** The port's standing swap: the ticks its mover spends swapping from the press, and their seconds. */
function portSwap(secondPressAt: number | null = null): { ticks: number; seconds: number; weaponAfter: number } {
  const { sim, w, send } = room();
  send(L2);
  let ticks = 1;
  for (let i = 1; i < 10 * TICK_HZ && w.swapping(); i++) {
    send(i === secondPressAt ? L2 : {});
    if (w.swapping()) ticks++;
  }
  return { ticks, seconds: ticks / TICK_HZ, weaponAfter: sim.weapon };
}

describe.skipIf(!presentM)('the L2 switch against RIFLE-RANGE-M-r0004 (capture-scored; external record)', () => {
  // `present` guards the reads; `as string`, not `!`, so BL-7's collection-time scan (tools/test/skipIfFactories.test.ts) passes.
  const unscoped = presentM ? trialsIn(M_DIR as string, /^M-M82-M2u-\d\.tsv\.gz$/) : [];
  const scoped = presentM ? trialsIn(M_DIR as string, /^M-M82-M2s-\d\.tsv\.gz$/) : [];

  it('reads the M2 cells: three unscoped trials and three scoped, each with two L2 presses', () => {
    expect(unscoped.length).toBe(3);
    expect(scoped.length).toBe(3);
    for (const t of [...unscoped, ...scoped]) expect(presses(t).length).toBe(2);
  });

  it("the press: the slot word changes on the row the pad buffer first shows L2; the port's mover swaps on the command carrying it", () => {
    for (const t of unscoped) {
      const first = presses(t)[0]!, change = t.rows.find((r, i) => i > 0 && r.slot !== t.rows[i - 1]!.slot)!;
      expect([t.name, change.n]).toEqual([t.name, first.n]);
      expect(change.slot).toBe('1');
      expect(swapSpan(t)!.first.n).toBe(first.n);                // the clip starts on the same row
    }
    const { sim, w, send } = room();
    send(L2);
    expect(w.swapping()).toBe(true);
    expect(sim.weapon).toBe(1);
  });

  it("the clip: the action word's swap span is within one update of the port's standing swap seconds (swapStand, 1.2388 s)", () => {
    // The port's swap: the seconds of the clip its mover picks (`Walker.swapWeapon`'s `SwapPick`, swapStand's playback x
    // ((n - 1) / n)^2), and the ticks the room's mover spends swapping on its 60 Hz clock: 74 ticks, the count the end test
    // `swapPlayedOut` (with its half-frame term, the original's) gives -- not a tick short (the review's F3); the record's
    // spans are held to one update of the clip's seconds.
    const { w } = room();
    const pick = w.swapWeapon('pistol')!;
    let ticks = 0;
    while (w.swapping() && ticks < 10 * TICK_HZ) { w.tick({ forward: 0, right: 0, boost: false }); ticks++; }
    const frames = pick.seconds / GAME_FRAME_DT;
    const spans = unscoped.map((t) => ({ t: t.name, steps: swapSpan(t)!.steps }));
    console.log(`rifleRangeM.capture: swap spans ${spans.map((s) => `${s.t} ${s.steps}`).join(', ')}; the port's clip ${pick.action} ${pick.seconds.toFixed(4)} s = ${frames.toFixed(2)} game frames (swapStand ${ACTION_CLIPS.swapStand.playback} x (${ACTION_CLIPS.swapStand.frames - 1}/${ACTION_CLIPS.swapStand.frames})^2); its mover swaps ${ticks} ticks = ${(ticks / TICK_HZ).toFixed(4)} s`);
    expect(pick.action).toBe('swapStand');
    // F3's pin: the end test `swapPlayedOut` (its half-frame term) gives 74 ticks on the room's clock, the mover with it.
    expect(playedOutCommand(ACTION_CLIPS.swapStand.playback, ACTION_CLIPS.swapStand.frames)).toBe(74);
    expect(ticks).toBe(74);
    for (const s of spans) expect(Math.abs(s.steps - frames), s.t).toBeLessThanOrEqual(1);
  });

  it('the second press inside the clip: the slot and the action do not change; the port leaves it and ends on the same tick', () => {
    for (const t of unscoped) {
      const second = presses(t)[1]!, span = swapSpan(t)!;
      expect(second.n > span.first.n && second.n < span.last.n, t.name).toBe(true);   // inside the clip
      const from = t.rows.findIndex((r) => r === second);
      expect(t.rows.slice(from, t.rows.indexOf(span.last) + 1).every((r) => r.slot === '1' && r.action === SWAP_ACTION), t.name).toBe(true);
    }
    const plain = portSwap(), pressed = portSwap(Math.round(0.62 * TICK_HZ));         // +0.97 s less the +0.35 s press
    expect(pressed.ticks).toBe(plain.ticks);
    expect(pressed.weaponAfter).toBe(1);
  });

  it("scoped (view state 5): neither press switches; the port's mover refuses a swap pressed after a scoped command", () => {
    for (const t of scoped) {
      expect(t.rows.every((r) => r.view === '5'), t.name).toBe(true);
      expect(t.rows.every((r) => r.slot === '0' && r.action !== SWAP_ACTION), t.name).toBe(true);
    }
    const { sim, w, send } = room();
    send({ buttons: Button.Scope });
    send({ buttons: Button.Scope | Button.Swap, weapon: 1 });
    expect(w.swapping()).toBe(false);
    expect(sim.weapon).toBe(0);
  });
});

// F3's pin outside the record's skip (the delta review's N3): port arithmetic, so it runs on every host.
describe('the swap end test, port arithmetic (no record needed)', () => {
  it("swapPlayedOut with its half-frame term gives 74 ticks for swapStand on the room's 60 Hz clock (75 without it, or at playback 1.34)", () => {
    expect(playedOutCommand(ACTION_CLIPS.swapStand.playback, ACTION_CLIPS.swapStand.frames)).toBe(74);
  });
});

describe.skipIf(!presentM2b)('the second L2 after the clip against RIFLE-RANGE-M2B-r0004 (capture-scored; external record)', () => {
  const trials = presentM2b ? trialsIn(M2B_DIR as string, /^M2b-M82-\d\.tsv\.gz$/) : [];

  it('reads the three M2b trials, each with two L2 presses, the second after the clip', () => {
    expect(trials.length).toBe(3);
    for (const t of trials) {
      const [first, second] = presses(t);
      expect(presses(t).length).toBe(2);
      expect(swapSpan(t)!.first.n).toBe(first!.n);
      expect(second!.n).toBeGreaterThan(swapSpan(t)!.last.n);
    }
  });

  it("the second press of the slot in hand: no change of slot and no clip (a same-slot no-op); the port's mover starts nothing", () => {
    for (const t of trials) {
      const second = presses(t)[1]!;
      const after = t.rows.slice(t.rows.indexOf(second));
      expect(after.every((r) => r.slot === '1' && r.action !== SWAP_ACTION), t.name).toBe(true);
    }
    const { sim, w, send } = room();
    send(L2);
    for (let i = 0; i < 10 * TICK_HZ && w.swapping(); i++) send();
    expect(sim.weapon).toBe(1);
    send(L2);
    expect(w.swapping()).toBe(false);
    expect(sim.weapon).toBe(1);
  });
});
