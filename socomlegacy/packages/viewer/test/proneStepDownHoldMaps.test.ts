// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { probeGround, SELECT_ABOVE, type Grid, type WorldPoly } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { type GroundData, type Stance, Walker, type WalkInput } from '../src/mover';
import { simMapFromBytes } from '../src/simMap';
import { closeAll, netPage, quad, STILL, Twin, type NetPage } from './helpers/netTwin';
import { turn } from './support/equalInTurns';

/**
 * The third delta of 8abc30cf08 and its guarantee, as re-cut after the hub run at 0c333e7fef (a browser adaptation,
 * OT.R27: the page's correction of its prediction; the room never told). Through a REAL NetClient and WalkMode: a still
 * page corrected toward the place the room's body rests -- a synthetic 40 degree ramp and the reviewer's MP72, MP2 and
 * MP6 candidates (the test fixtures; skipped without them, said) -- under the room's snapshots. The spread first (the
 * walk holds a rise it would take back and reports a rise it takes itself); where the room's first snapshot past the
 * spread's last installment still finds a still page off its feet, the walk took the spread back and the client lays the
 * remainder whole (`NetClient.judgeSpread`, `CORRECTION_BLOCKED_EPSILON_ADAPTATION`). EVERY still spread reaches the
 * room and stays; no tick rises past its installments and the walk's own step (no pop) but MP6's prone case, whose pop
 * is the walk's own pick (LATER 2666); none fires where the spread rides (the ramp), for a moving page, or for a still
 * page under corrections under the epsilon.
 * TEST FAULTS FIXED (the assertions unchanged): the room's place is where its body RESTS (`restAt`: settled x and z), not
 * the probe's point -- the hub run at 0c333e7fef put MP2's room 0.70 u inside a wall's reach that way; and the room's
 * snapshots keep coming after the first (as in play), where the first version sent one.
 */

afterEach(() => closeAll());
/** The walk's own step: its pick reaches its probe lift plus `SELECT_ABOVE` over the feet (`selectFloor`). */
const lift = (w: Walker): number => (w as unknown as { probeLift: () => number }).probeLift() + SELECT_ABOVE;
const blocked = (p: NetPage): number => (p.client as unknown as { blockedCorrections?: number }).blockedCorrections ?? 0;
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };

/**
 * Where a walker of `stance` placed near (x, y, z) comes to rest -- its walls and floor settled, then still 8 more ticks --
 * or null; `why` says which (the second reader of d2af430fb1's LATER: a refusal to stand is not restlessness).
 */
function restAt(g: Grid, x: number, y: number, z: number, stance: Stance, why: { r?: string } = {}): [number, number, number] | null {
  const v = new Walker(g);
  if (!v.place(x, y + 0.5, z) || Math.abs(v.state.y - y) > 0.2) { why.r = 'not stood'; return null; }
  if (stance !== 'stand') v.stance = stance;
  for (let i = 0; i < 16; i++) v.tick(STILL);
  const at: [number, number, number] = [v.state.x, v.state.y, v.state.z];
  for (let i = 0; i < 8; i++) v.tick(STILL);
  if (v.airborne || Math.abs(v.state.y - y) > 0.25 || Math.hypot(v.state.x - at[0], v.state.y - at[1], v.state.z - at[2]) > 1e-9) { why.r = 'restless'; return null; }
  return at;
}

/**
 * One page on `p` stood at `at`, the room's body at rest at `at` + `e`, its snapshots every 2 ticks `lag` commands behind
 * from the first (`move`: the page's own input by tick, still when absent). Whether the page stands at the room from tick
 * 70 to 100, the largest tick's rise past its installments and the walk's step, and the whole lays. Null when either end
 * cannot be stood on.
 */
function stillCase(p: NetPage, g: Grid, at: readonly [number, number, number], e: readonly [number, number, number], stance: Stance, phase: number, lag: number, move?: (i: number) => WalkInput, told = true, why: { r?: string } = {}) {
  const dw: { r?: string } = {}, sw: { r?: string } = {};
  const dest = restAt(g, at[0] + e[0], at[1] + e[1], at[2] + e[2], stance, dw);
  if (dest === null) { why.r = `the room's point ${dw.r}`; return null; }
  if (restAt(g, at[0], at[1], at[2], stance, sw) === null) { why.r = `the start ${sw.r}`; return null; }
  p.socket.server({ type: 'spawn', id: 3, at: [at[0], at[1], at[2]], yaw: 0, after: p.sent() } as never);
  if (stance !== 'stand') p.w().stance = stance;
  p.setWish(STILL);
  for (let i = 0; i < 12 + phase; i++) p.walk.frame(1 / 60);
  const w0 = p.w();
  if (w0.airborne || Math.abs(w0.state.y - at[1]) > 0.2 || Math.hypot(w0.state.x - at[0], w0.state.z - at[2]) > 0.2) { why.r = 'the start restless on the page'; return null; }
  const walk = p.walk as unknown as { nudge: (dx: number, dy: number, dz: number, ack?: number) => void; correctionPending: (dx: number, dy: number, dz: number) => void };
  const nudge = walk.nudge.bind(p.walk), pending = walk.correctionPending.bind(p.walk);
  let laidY = 0;
  walk.nudge = (dx, dy, dz, ack) => { laidY += dy; nudge(dx, dy, dz, ack); };
  if (!told) walk.correctionPending = () => undefined;           // a page told nothing: the walk never hears the pending correction
  const lays0 = blocked(p), first = p.sent(), laysAt: number[] = [];
  p.snap(first, dest);
  let pop = -Infinity, stayed = true;
  for (let i = 0; i < 100; i++) {
    if (move) p.setWish(move(i));
    const b0 = blocked(p);
    if (i % 2 === 0 && p.sent() - lag > first) p.snap(p.sent() - lag, dest);
    if (blocked(p) > b0) laysAt.push(i);                         // a lay is made as its snapshot is heard
    const y0 = p.w().state.y;
    laidY = 0;
    p.walk.frame(1 / 60);
    pop = Math.max(pop, p.w().state.y - y0 - laidY - lift(p.w()));
    const w = p.w();
    if (i >= 70 && (w.airborne || Math.hypot(w.state.x - dest[0], w.state.y - dest[1], w.state.z - dest[2]) > 0.05)) stayed = false;
  }
  walk.nudge = nudge; walk.correctionPending = pending;
  p.setWish(STILL);
  return { reached: stayed, pop, lays: blocked(p) - lays0, laysAt };
}

/**
 * The reviewer's candidates over a map: 300 cells, eight ways, 2-6 u, rises 0.2-8 u onto walkable floors; the cells from
 * `from` to `to` (the sweep runs in thirds, so no one test holds the worker past its heartbeat).
 */
function* candidates(g: Grid, from = 0, to = 300): Generator<{ at: [number, number, number]; e: [number, number, number]; stance: Stance; phase: number }> {
  const P = g.params;
  let seed = 12345;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let c = 0; c < to; c++) {
    const keep = c >= from;
    const x = P.originX + rnd() * P.cellDim * P.cellsX, z = P.originZ + rnd() * P.cellDim * P.cellsZ;
    const floors = probeGround(g, x, z).filter((h) => h.normal[1] > 0.64);
    for (const h of floors.slice(0, 3)) for (let d = 0; d < 8; d++) for (const r of [2, 4, 6]) {
      const a = (d * Math.PI) / 4, x2 = x + r * Math.cos(a), z2 = z + r * Math.sin(a);
      const h2 = probeGround(g, x2, z2).filter((q) => q.normal[1] > 0.64 && q.y > h.y + 0.2 && q.y <= h.y + 8).sort((p1, p2) => p1.y - p2.y)[0];
      if (!h2) continue;
      for (const stance of ['prone', 'crouch', 'stand'] as Stance[]) {
        const phase = Math.floor(rnd() * 3);
        if (keep) yield { at: [x, h.y, z], e: [x2 - x, h2.y - h.y, z2 - z], stance, phase };
      }
    }
  }
}

/** The nine of the hub run at fc7629e346 (MP6 prone missed and popped): the walls pushing the spread back, or the walk's own pick onto another floor. */
const NAMED: Array<{ map: string; x: number; y: number; z: number; e: [number, number]; stance: Stance; restless?: true }> = [
  { map: 'RUN/MP72.ZDB', x: 856.23, y: 91.95, z: 1682.2, e: [-4.24, 4.24], stance: 'crouch' },
  { map: 'RUN/MP72.ZDB', x: 856.23, y: 91.95, z: 1682.2, e: [-4.24, 4.24], stance: 'stand' },
  { map: 'RUN/MP72.ZDB', x: 856.23, y: 91.95, z: 1682.2, e: [-4, 0], stance: 'crouch' },
  { map: 'RUN/MP72.ZDB', x: 856.23, y: 91.95, z: 1682.2, e: [-4, 0], stance: 'stand' },
  { map: 'RUN/MP72.ZDB', x: 856.23, y: 91.95, z: 1682.2, e: [-4.24, -4.24], stance: 'crouch' },
  { map: 'RUN/MP72.ZDB', x: 856.23, y: 91.95, z: 1682.2, e: [-4.24, -4.24], stance: 'stand' },
  { map: 'RUN/MP6.ZDB', x: 1230.04, y: 0, z: 1770.47, e: [6, 0], stance: 'prone' },
  // A TEST FAULT, named (the hub run at 0c333e7fef): a crouched body never rests at this start -- the walls push it 0.5 u
  // back and forth every tick, the walk's own, before any correction (the probe at fc7629e346: x -0.245 / 0.255) -- so
  // it is no still correction case; it is held here as exactly that.
  { map: 'RUN/MP6.ZDB', x: 1230.04, y: 0, z: 1770.47, e: [6, 0], stance: 'crouch', restless: true },
];
const namedOf = (map: string, at: readonly number[], e: readonly number[], stance: Stance) =>
  NAMED.find((n) => n.map === map && n.stance === stance && Math.abs(at[0]! - n.x) < 0.01 && Math.abs(at[1]! - n.y) < 0.01 && Math.abs(at[2]! - n.z) < 0.01 && Math.abs(e[0]! - n.e[0]) < 0.01 && Math.abs(e[2]! - n.e[1]) < 0.01);
/** MP6's prone case: the walk's own pick pops the body about 11 u onto a platform mid-spread (LATER 2666); the room's snapshot lays it back. */
const ownPop = (map: string, at: readonly number[], e: readonly number[], stance: Stance): boolean =>
  map === 'RUN/MP6.ZDB' && stance === 'prone' && Math.abs(at[0]! - 1230.04) < 0.01 && Math.abs(at[2]! - 1770.47) < 0.01 && Math.abs(e[0]! - 6) < 0.01;

/** `ownPop`'s case on two fresh pages, the same commands: its pop, and the pop of a page whose walk is told nothing pending (d2af430fb1's control). */
function popAgainstToldNothing(ground: GroundData, g: Grid, at: readonly [number, number, number], e: readonly [number, number, number], stance: Stance, phase: number) {
  const r = stillCase(netPage(ground, at, stance), g, at, e, stance, phase, 6)!;
  const t = stillCase(netPage(ground, at, stance), g, at, e, stance, phase, 6, undefined, false)!;
  return { pop: r.pop, control: t.pop, reached: r.reached };
}

const seenByMap = new Map<string, number>(), ranByMap = new Map<string, number>();
describe('a correction always converges: the spread first, the remainder laid whole where the room finds a still page\'s spread taken back', () => {
  it('a 40 degree ramp over a floor (synthetic): prone, crouched and standing corrections 2-14 u up it reach the room with ZERO whole lays', async () => {
    const k = Math.tan((40 * Math.PI) / 180);
    const polys: WorldPoly[] = [
      quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor'),
      quad([-50, 2, 0, 50, 2, 0, 50, 2 + 40 * k, 40, -50, 2 + 40 * k, 40], 'worldmodel/ramp'),
    ];
    const bad: string[] = [];
    let ran = 0, lays = 0;
    for (const stance of ['prone', 'crouch', 'stand'] as Stance[]) {
      const p = netPage(polys, [0, 2 + 5 * k, 5], stance);
      for (const run of [2, 4, 6, 8, 10, 14]) {
        await turn();                                              // LATER 2631: the worker answers between cases
        const r = stillCase(p, p.grid, [0, 2 + 5 * k, 5], [0, run * k, run], stance, 0, 6);
        if (!r) continue;
        ran++; lays += r.lays;
        if (!r.reached) bad.push(`${stance} ${run} u up: never at the room`);
        if (r.pop > 1e-6) bad.push(`${stance} ${run} u up: a tick rose ${r.pop.toFixed(3)} u past its installments and the walk's step`);
      }
      closeAll();
    }
    console.log(`RAMP: ${ran} corrections, ${lays} whole lays`);
    expect(ran, 'set-up: corrections ran').toBeGreaterThan(0);
    expect(bad).toEqual([]);
    expect(lays, 'the spread rides the ramp: no whole lay (the reviewer\'s L-a stays closed)').toBe(0);
  });

  for (const map of ['RUN/MP72.ZDB', 'RUN/MP2.ZDB', 'RUN/MP6.ZDB']) for (const [from, to] of [[0, 100], [100, 200], [200, 300]] as const) {
    it.skipIf(!fixture(map))(`${map} cells ${from}-${to}: stairs and slopes, every still spread reaches the room and stays, no pop but MP6 prone's own pick (LATER 2666: up about 11 u for a few ticks, then laid down); the nine named among them; the whole lays counted`, async () => {
      const ground: GroundData = simMapFromBytes(fixture(map)!, map).ground!;
      const pages = new Map<Stance, NetPage>();
      const first = netPage(ground, [0, 0, 0], 'stand');
      pages.set('stand', first);
      const bad: string[] = [], seen: string[] = [], laid: string[] = [];
      let ran = 0, lays = 0;
      for (const c of candidates(first.grid, from, to)) {
        await turn();                                              // LATER 2631: the worker answers between cases
        let p = pages.get(c.stance);
        if (!p) { p = netPage(ground, c.at, c.stance); pages.set(c.stance, p); }
        const why: { r?: string } = {};
        const r = stillCase(p, first.grid, c.at, c.e, c.stance, c.phase, 6, undefined, true, why);
        const at = `${c.stance} at (${c.at[0].toFixed(2)}, ${c.at[1].toFixed(2)}, ${c.at[2].toFixed(2)}) +(${c.e.map((v) => v.toFixed(2)).join(', ')})`;
        const name = namedOf(map, c.at, c.e, c.stance);
        if (!r) {
          // The second reader of d2af430fb1's LATER: a named restless case counts only a restless START, never any refusal.
          const restless = /^the start restless/.test(why.r ?? '');
          if (name) seen.push(`${at}: ${name.restless && restless ? `restless at its start (the walk's own: ${why.r}), as named` : `NOT STOOD (${why.r})`}`);
          if (name && !(name.restless && restless) && bad.length < 20) bad.push(`NOT STOOD ${at} (${why.r})`);
          continue;
        }
        ran++; lays += r.lays;
        if (r.lays > 0 && !name) laid.push(`${at}: ${r.lays} whole lay(s)`);   // the unnamed ones, for the record
        if (name) seen.push(`${at}: ${r.reached ? 'reached' : 'MISS'}, ${r.lays} whole lay(s)`);
        if (name?.restless && bad.length < 20) bad.push(`STOOD ${at}: named restless, but it rests`);
        if (!r.reached && bad.length < 20) bad.push(`MISS ${at}`);
        if (r.pop > 1e-6 && !ownPop(map, c.at, c.e, c.stance) && bad.length < 20) bad.push(`POP ${at}: ${r.pop.toFixed(3)} u`);
        // The review of e036f3b903, (6): the merge 2c31f6550e kept this case's convergence but lost its second parent's
        // (d2af430fb1) bound on the pop itself -- the walk's own pick, exempt from the zero bound above, is held to no
        // more than a page told nothing pops at the same place (each on a fresh page, on the same command numbers).
        if (ownPop(map, c.at, c.e, c.stance)) {
          const pr = popAgainstToldNothing(ground, first.grid, c.at, c.e, c.stance, c.phase);
          console.log(`OWN POP ${at}: ${pr.pop.toFixed(3)} u, a page told nothing ${pr.control.toFixed(3)} u`);
          if (pr.pop > Math.max(0, pr.control) + 1e-6 && bad.length < 20) bad.push(`POP WORSE ${at}: ${pr.pop.toFixed(3)} u past its installments and step where a page told nothing ${pr.control.toFixed(3)}`);
        }
        if (r.lays > 1 && bad.length < 20) bad.push(`TWICE ${at}: ${r.lays} whole lays for one correction`);
      }
      console.log(`MAP ${map} cells ${from}-${to}: ${ran} still corrections, ${lays} whole lays\n  ${seen.join('\n  ')}${laid.length ? `\n  laid, unnamed:\n  ${laid.join('\n  ')}` : ''}`);
      ranByMap.set(map, (ranByMap.get(map) ?? 0) + ran);
      if (to === 300) expect(ranByMap.get(map), 'set-up: corrections ran over the map').toBeGreaterThan(50);
      expect(bad).toEqual([]);
      seenByMap.set(map, (seenByMap.get(map) ?? 0) + seen.length);  // the thirds run in order: the last counts them all
      if (to === 300) expect(seenByMap.get(map), 'the named cases ran').toBe(NAMED.filter((n) => n.map === map).length);
    }, 900_000);
  }
});

describe('the named cases at the room\'s acks 0, 6 and 12 behind; a page that moves; a newer correction; after a whole lay', () => {
  const RAIL: [number, number, number] = [856.2299734354019, 91.94997758750026, 1682.1996879577637];
  it.skipIf(!fixture('RUN/MP72.ZDB'))('MP72\'s railing cases (the walls pushed a standing spread 4.36 u back), acks 0, 6 and 12 behind: each converges by ONE whole lay after the first spread', async () => {
    const ground: GroundData = simMapFromBytes(fixture('RUN/MP72.ZDB')!, 'RUN/MP72.ZDB').ground!;
    const bad: string[] = [];
    for (const stance of ['crouch', 'stand'] as Stance[]) {
      const p = netPage(ground, RAIL, stance);
      for (const lag of [0, 6, 12]) for (const e of [[-4.243, 0.443, 4.243], [-4, 0.443, 0], [-4.243, 0.443, -4.243]] as const) {
        await turn();
        const r = stillCase(p, p.grid, RAIL, e, stance, 0, lag);
        if (!r) { bad.push(`${stance} lag ${lag} (${e.join(', ')}): not stood`); continue; }
        if (!r.reached || r.lays !== 1) bad.push(`${stance} lag ${lag} (${e.join(', ')}): ${r.reached ? 'reached' : 'MISS'}, ${r.lays} whole lays`);
      }
      closeAll();
    }
    expect(bad).toEqual([]);
  }, 300_000);
  it.skipIf(!fixture('RUN/MP6.ZDB'))('MP6\'s prone case (LATER 2666: the walk\'s own pick onto the platform), by itself: it reaches the room, and pops no more than a page told nothing at the same place (the review of e036f3b903, (6): d2af430fb1\'s bound, lost by the merge 2c31f6550e)', () => {
    const ground: GroundData = simMapFromBytes(fixture('RUN/MP6.ZDB')!, 'RUN/MP6.ZDB').ground!;
    const g = netPage(ground, [0, 0, 0], 'stand').grid;
    closeAll();
    let found = 0;
    for (const c of candidates(g, 0, 300)) {
      if (!ownPop('RUN/MP6.ZDB', c.at, c.e, c.stance)) continue;
      found++;
      const pr = popAgainstToldNothing(ground, g, c.at, c.e, c.stance, c.phase);
      console.log(`MP6 prone own pop: ${pr.pop.toFixed(3)} u, a page told nothing ${pr.control.toFixed(3)} u, ${pr.reached ? 'reached' : 'MISS'}`);
      expect(pr.reached, 'reaches the room').toBe(true);
      expect(pr.pop, 'no worse than a page told nothing').toBeLessThanOrEqual(Math.max(0, pr.control) + 1e-6);
      closeAll();
    }
    expect(found, 'set-up: the named case among the candidates').toBe(1);
  }, 300_000);
  // The review of e036f3b903, (1): this case asked for no whole lay in its 100 ticks at all, so it held a page come to rest
  // again short of a resting room (its first judgement declined: it moved) the way the livelock left it. Now: none while
  // it moves (spread as before; the room re-measures a moving body); once it is still again, a judgement of its own --
  // whose span holds no moving command (`judgeSpread`'s commands) -- may lay what its walls take back.
  it.skipIf(!fixture('RUN/MP72.ZDB'))('a page that starts moving during the spread: no whole lay while it moves (spread as before; the room re-measures a moving body); still again, at most one, after its last move', () => {
    const ground: GroundData = simMapFromBytes(fixture('RUN/MP72.ZDB')!, 'RUN/MP72.ZDB').ground!;
    const p = netPage(ground, RAIL, 'crouch');
    const r = stillCase(p, p.grid, RAIL, [-4, 0.443, 0], 'crouch', 0, 6, (i) => (i >= 2 && i < 30 ? FORWARD : STILL));
    expect(r, 'set-up: stood').not.toBeNull();
    console.log(`MOVED THEN STILL: ${r!.lays} whole lays at ticks ${r!.laysAt.join(', ') || '-'}, ${r!.reached ? 'reached' : 'not reached'}`);
    expect(r!.laysAt.filter((i) => i < 30), 'a whole lay while the page moved').toEqual([]);
    expect(r!.lays).toBeLessThanOrEqual(1);
    // The third reader of 171f8c9fce: `lays <= 1` alone passed a page that stayed short of the resting room after it let
    // go of the stick with no lay at all -- the earlier livelock. It already measures `reached`: the page ends at the room.
    expect(r!.reached, 'still again, the page reaches the room').toBe(true);
  });
  it.skipIf(!fixture('RUN/MP72.ZDB'))('a newer correction heard before the deciding snapshot (acks 12 behind) becomes the spread to judge: one judgement per spread, one whole lay in all, at the room', () => {
    const ground: GroundData = simMapFromBytes(fixture('RUN/MP72.ZDB')!, 'RUN/MP72.ZDB').ground!;
    const p = netPage(ground, RAIL, 'crouch');
    const r = stillCase(p, p.grid, RAIL, [-4, 0.443, 0], 'crouch', 0, 12);
    expect(r, 'set-up: stood').not.toBeNull();
    const k = p.client as unknown as { corrections: { small: number } };
    expect(k.corrections.small, 'set-up: more than one correction heard').toBeGreaterThan(1);
    expect(r!.reached).toBe(true);
    expect(r!.lays).toBe(1);
  });
  it.skipIf(!fixture('RUN/MP72.ZDB'))('converged and stays after a whole lay: the room still there, its snapshots 6 behind -- 300 idle ticks, then strafing 120 with the room -- one whole lay in all', () => {
    const ground: GroundData = simMapFromBytes(fixture('RUN/MP72.ZDB')!, 'RUN/MP72.ZDB').ground!;
    const p = netPage(ground, RAIL, 'crouch');
    const dest = restAt(p.grid, RAIL[0] - 4, RAIL[1] + 0.443, RAIL[2], 'crouch');
    expect(dest, 'set-up: the room\'s place').not.toBeNull();
    const twin = new Twin(p, dest!, 'crouch');
    for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
    let last = p.sent(), far = 0;
    twin.follow(-1, last, STILL);
    const RIGHT: WalkInput = { forward: 0, right: 0.6, boost: false };
    for (let i = 0; i < 480; i++) {
      const input = i < 360 ? STILL : RIGHT;
      if (i % 2 === 0) { const a = Math.max(0, p.sent() - 6); p.snap(a, twin.pos(a)); }
      p.setWish(input);
      p.walk.frame(1 / 60);
      twin.follow(last, p.sent(), input); last = p.sent();
      const w = p.w();
      if (i >= 60 && Math.hypot(w.state.x - twin.r.state.x, w.state.y - twin.r.state.y, w.state.z - twin.r.state.z) > 0.05) far++;
    }
    expect(far, 'ticks apart from the room after the first second').toBe(0);
    expect(blocked(p), 'one whole lay').toBe(1);
  });
});

describe('the guarantee does not fire where it must not', () => {
  for (const map of ['RUN/MP72.ZDB', 'RUN/MP2.ZDB', 'RUN/MP6.ZDB']) {
    it.skipIf(!fixture(map))(`${map}: 2,000 ticks of WALKING with the room's snapshots 6 behind and a one-tick divergence every 50: ZERO whole lays`, () => {
      const ground: GroundData = simMapFromBytes(fixture(map)!, map).ground!;
      const { p, twin, rnd } = walkFrom(ground);
      let last = p.sent(), input: WalkInput = STILL;
      for (let i = 0; i < 2000; i++) {
        if (i % 40 === 0) input = { forward: rnd() * 2 - 1, right: rnd() * 2 - 1, boost: false };
        if (i % 2 === 0) { const a = Math.max(0, p.sent() - 6); p.snap(a, twin.pos(a)); }
        p.setWish(input);
        p.walk.frame(1 / 60);
        const roomInput = i % 50 === 25 ? { ...input, right: Math.max(-1, Math.min(1, input.right + 0.5)) } : input;   // the room's body a tick apart
        twin.follow(last, p.sent(), roomInput); last = p.sent();
      }
      const k = p.client as unknown as { corrections: { small: number; snapped: number } };
      console.log(`WALKING ${map}: ${k.corrections.small} smoothed corrections, ${k.corrections.snapped} snapped, ${blocked(p)} whole lays`);
      expect(blocked(p)).toBe(0);
    }, 300_000);
    it.skipIf(!fixture(map))(`${map}: a STILL page under small corrections (the room's place jittered under the epsilon, 2,000 ticks): ZERO whole lays`, () => {
      const ground: GroundData = simMapFromBytes(fixture(map)!, map).ground!;
      const { p, twin, rnd } = walkFrom(ground);
      for (let i = 0; i < 2000; i++) {
        if (i % 2 === 0) {
          const a = Math.max(0, p.sent() - 6), at = twin.pos(a), j = 0.1;   // under CORRECTION_BLOCKED_EPSILON_ADAPTATION (0.25)
          p.snap(a, [at[0] + (rnd() - 0.5) * 2 * j, at[1], at[2] + (rnd() - 0.5) * 2 * j]);
        }
        p.walk.frame(1 / 60);
        twin.follow(p.sent() - 1, p.sent(), STILL);
      }
      const k = p.client as unknown as { corrections: { small: number } };
      console.log(`STILL ${map}: ${k.corrections.small} smoothed corrections, ${blocked(p)} whole lays`);
      expect(blocked(p)).toBe(0);
    }, 300_000);
  }
});

/** A page and its twin room standing on an open floor of the map (a seeded pick), facing -z. */
function walkFrom(ground: GroundData) {
  const probe = netPage(ground, [0, 0, 0], 'stand');
  const g = probe.grid, P = g.params;
  closeAll();
  let seed = 99;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let start: [number, number, number] | null = null;
  for (let c = 0; c < 2000 && !start; c++) {
    const x = P.originX + rnd() * P.cellDim * P.cellsX, z = P.originZ + rnd() * P.cellDim * P.cellsZ;
    const h = probeGround(g, x, z).filter((q) => q.normal[1] > 0.95)[0];
    if (h) start = restAt(g, x, h.y, z, 'stand');
  }
  expect(start, 'set-up: a place to walk from').not.toBeNull();
  const p = netPage(ground, start!, 'stand');
  const twin = new Twin(p, start!, 'stand');
  for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
  twin.follow(-1, p.sent(), STILL);
  return { p, twin, rnd };
}
