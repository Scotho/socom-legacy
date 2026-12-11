import { describe, expect, it } from 'vitest';
import type { AiLoc } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { simMapFromBytes, type SimMap } from '../../viewer/src/sim';
import { ExtractionAuthority, type ExtractionHost } from '../src/extraction';
import type { HostageWorldBody } from '../src/hostageAi';
import type { FollowTrail } from '../src/hostageFollow';
import { HostagePathPlanner } from '../src/hostagePath';

/**
 * FISHHOOK-TRAIL (the owner's Fish Hook report, v0.4.33; simulation track; reading, pending review; research 404 s38).
 * The leader's trail in r0004's body cell update (`FUN_005be100` D4:L512729-512778, r0001's `FUN_005b7ba0`
 * D:L471291-471325): each frame the located cell goes to `+0xe4`; on a walkable cell an entry is appended only when that
 * cell CHANGED or `+0x1061` bit 6 (the forced add, set by the running jump's launch: r0001 `FUN_0057e1b0` D:L440838) is
 * set; and r0004 only (D4:L512769-512777), right after that append, for a human's body (controller slot `+0x2c`) online,
 * the trail is emptied when the body's blend is 8-11 (launch, fall, land, land hard, as the animset maps them). The
 * standing jump (`seal_jump`) is none of them and never empties it.
 *
 * Measured on the original by seat-shadow (set-up not read by this author): PRONE-CRAWL-FOLLOW-2-r0004 and research 417
 * s25.10's scenario D (a running jump empties the trail within a frame of the launch, in the cell jumped from, and it
 * stays empty through the air, the landing and the stand after); FH-LEDGE-ROUTE-PC4 (the page's follower spliced
 * across the soil-0 band from the terrace cell (198,143) to the beach cell (198,151) through the trail's arm).
 *
 * The scene is hostageTrailStart's: an EXTRACTION authority on MP71 with one SEAL seat moved by the test as the room moves
 * a body; `launch` and `jumpBlend` are what the room's `bodies()` gives a human seat from its walker's action.
 */

const MP71 = fixture('RUN/MP71.ZDB');
type V3 = [number, number, number];
const LEADER = 1;
const same = (a: AiLoc, b: AiLoc | null): boolean => !!b && a.map === b.map && a.x === b.x && a.z === b.z;
/** The body as the room gives it, the two jump fields optional (absent: a fixture, a hostage, a CPU seat). */
type Body = HostageWorldBody & { launch?: number; jumpBlend?: boolean };

/** A cell-by-cell walk of `depth` cells from `from` over traversable, travellable, self-locating 4-neighbours (BFS). */
function walkFrom(planner: HostagePathPlanner, from: AiLoc, depth: number): AiLoc[] {
  const key = (c: AiLoc) => `${c.x}:${c.z}`;
  const parent = new Map<string, AiLoc | null>([[key(from), null]]);
  let ring: AiLoc[] = [from];
  for (let d = 0; d < depth && ring.length; d++) {
    const next: AiLoc[] = [];
    for (const c of ring) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const n = { map: c.map, x: c.x + dx, z: c.z + dz };
      if (parent.has(key(n)) || !planner.traversable(n) || !planner.canTravel(c, n)) continue;
      if (!same(n, planner.locate(planner.point(n)))) continue;
      parent.set(key(n), c); next.push(n);
    }
    ring = next;
  }
  const end = ring[0];
  if (!end) throw new Error('no walk of that depth from the hostage');
  const out: AiLoc[] = [];
  for (let c: AiLoc | null | undefined = end; c; c = parent.get(key(c))) out.push(c);
  return out.reverse();
}

/**
 * A walkable route cell `a` (two or more cells from `from`, reached as `walkFrom` walks) beside a located NON-walkable
 * cell `b`: a stored cell whose soil is 0, 8, 9 or 10 (`traversable` false) and whose own centre locates back to it, so a
 * body standing there is located (`+0xe4` written, D:L471283) but takes the non-walkable branch (D:L471293-471306).
 * Null when none lies within `depth` cells.
 */
function besideBlocked(planner: HostagePathPlanner, from: AiLoc, depth: number): { path: AiLoc[]; b: AiLoc } | null {
  const key = (c: AiLoc) => `${c.x}:${c.z}`;
  const parent = new Map<string, AiLoc | null>([[key(from), null]]);
  let ring: AiLoc[] = [from];
  for (let d = 0; d < depth && ring.length; d++) {
    if (d >= 2) for (const c of ring) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const b = { map: c.map, x: c.x + dx, z: c.z + dz };
      if (planner.word(b) === null || planner.traversable(b) || !same(b, planner.locate(planner.point(b)))) continue;
      const path: AiLoc[] = [];
      for (let at: AiLoc | null | undefined = c; at; at = parent.get(key(at))) path.push(at);
      return { path: path.reverse(), b };
    }
    const next: AiLoc[] = [];
    for (const c of ring) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const n = { map: c.map, x: c.x + dx, z: c.z + dz };
      if (parent.has(key(n)) || !planner.traversable(n) || !planner.canTravel(c, n)) continue;
      if (!same(n, planner.locate(planner.point(n)))) continue;
      parent.set(key(n), c); next.push(n);
    }
    ring = next;
  }
  return null;
}

function scene(fields = true) {
  const map: SimMap = { ...simMapFromBytes(MP71!, 'RUN/MP71.ZDB'), gameType: 4 };
  const lead: Body = { id: LEADER, feet: [0, 0, 0], alive: true, team: 1, yaw: 0, velocity: [0, 0, 0], topSpeed: 65, stance: 0 };
  if (fields) { lead.launch = 0; lead.jumpBlend = false; }
  const host: ExtractionHost = { tick: () => 0, live: () => true, random: () => 0.5, bodies: () => [lead], send: () => {},
    seat: (id) => ({ id, feet: lead.feet, alive: true, spectator: false, team: 'seal' }) };
  const ext = ExtractionAuthority.of(map, host)!;
  const planner = new HostagePathPlanner(map.ai!);
  const home = planner.locate(ext.hostages[0]!.at)!;
  /** One game frame: two room ticks (the room's 60 Hz into `GAME_FRAME_DT`). */
  const frame = (): void => { ext.step(); ext.step(); };
  /** A placement of the leader's body (a spawn, a respawn, a teleport): a new stamp, as `Walker.place` gives one. */
  const place = (cell: AiLoc): void => {
    lead.feet = planner.point(cell); lead.velocity = [0, 0, 0];
    lead.placement = (lead.placement ?? 0) + 1;
    frame();
  };
  /** The leader on `cell` for `frames` game frames (a step to a neighbour, no placement). */
  const stand = (cell: AiLoc, frames = 1): void => {
    lead.feet = planner.point(cell);
    for (let k = 0; k < frames; k++) frame();
  };
  const trail = (): FollowTrail | undefined => (ext as unknown as { trails: Map<number, FollowTrail> }).trails.get(LEADER);
  const count = (): number => trail()?.points.length ?? 0;
  // The first game frame: GAME_FRAME_DT (525/15734 s) is a hair over two 60 Hz room ticks, so the first two steps run NO
  // game frame (the accumulator's carry falls 3.5e-5 s short). Three steps put a frame behind us and a carry ahead, so
  // each `frame()` below runs exactly one game frame for the ~480 frames before the drift eats the carry (these tests
  // use well under 100). The leader's body at the origin locates nowhere, so this lays no entry; it builds its trail.
  ext.step(); ext.step(); ext.step();
  const route = walkFrom(planner, home, 14);
  return { ext, planner, home, lead, frame, place, stand, trail, count, route };
}

describe.skipIf(!MP71)('FISHHOOK-TRAIL: a jump empties a human leader\'s trail (MP71, dev-disc; FIXTURES_ABSENT skips)', () => {
  it('A, the running jump: the launch forces an add in the cell jumped from and empties the trail; it stays empty in the air, through the landing and the stand after; a new cell starts it again', () => {
    const s = scene();
    s.place(s.route[1]!);
    for (const c of s.route.slice(2, 8)) s.stand(c, 3);
    expect(s.count(), 'seven cells walked since the placement').toBe(7);
    // The launch (blend 8): a new launch serial, the body still in its cell -- bit 6's forced add, then the clear.
    s.lead.launch = 41; s.lead.jumpBlend = true;
    s.stand(s.route[7]!);
    expect(s.count(), 'scenario D: 0 at the first frame after the launch, the body in its starting cell').toBe(0);
    s.stand(s.route[7]!, 2);
    expect(s.count()).toBe(0);
    // In the air over three walkable cells, the launch still the body's action (its serial unchanged): 0 each frame.
    for (const c of s.route.slice(8, 11)) {
      s.stand(c);
      expect(s.count(), `in the air over (${c.x},${c.z})`).toBe(0);
    }
    // The landing clip (blend 10): no launch now, still a jump blend; standing in the landing cell.
    s.lead.launch = 0;
    s.stand(s.route[10]!, 5);
    expect(s.count(), 'through the landing').toBe(0);
    // The landing over, standing: nothing appended on an unchanged cell -- no re-seed of the empty trail.
    s.lead.jumpBlend = false;
    s.stand(s.route[10]!, 30);
    expect(s.count(), 'standing after the landing: no entry on an unchanged cell').toBe(0);
    s.stand(s.route[11]!);
    expect(s.count(), 'one new walkable cell').toBe(1);
  });

  it('B, the walk-off: a fall (blend 9) with no launch appends nothing on the unchanged cell, then the first new walkable cell empties the trail', () => {
    const s = scene();
    s.place(s.route[1]!);
    for (const c of s.route.slice(2, 8)) s.stand(c, 3);
    expect(s.count()).toBe(7);
    s.lead.jumpBlend = true;                                      // `Jump fall` (PostCheckDIDown -> FUN_005832c0), no bit 6
    s.stand(s.route[7]!, 4);
    expect(s.count(), 'no append on an unchanged cell, so no clear').toBe(7);
    s.stand(s.route[8]!);
    expect(s.count(), 'the first new walkable cell appends, then the clear').toBe(0);
    s.lead.jumpBlend = false;
    s.stand(s.route[8]!, 4);
    expect(s.count()).toBe(0);
    s.stand(s.route[9]!);
    expect(s.count()).toBe(1);
  });

  it('C, the controls: with no jump blend (the standing jump, a clipless landing) the trail grows as before; a body with neither field never clears', () => {
    const s = scene();
    s.place(s.route[1]!);
    for (const c of s.route.slice(2, 12)) s.stand(c, 3);
    expect(s.count()).toBe(11);
    s.stand(s.route[11]!, 10);
    expect(s.count(), 'standing adds nothing').toBe(11);
    const bare = scene(false);
    bare.place(bare.route[1]!);
    for (const c of bare.route.slice(2, 12)) bare.stand(c, 3);
    expect(bare.count()).toBe(11);
    // A bot's or a fixture's body: no fields, so no clear whatever it does.
    expect('launch' in bare.lead || 'jumpBlend' in bare.lead).toBe(false);
  });

  it('D, the splice: the trail laid across the terrace band (198,143) -> (198,151), then a running jump: the follower\'s extend from (198,143) has no trail arm', () => {
    const s = scene();
    // The terrace's last walkable cell (198,143) at (1944.58, 119.96, 1381.81) and the beach goal (198,151): atlas' drop
    // read (`fishhook-hostage-drop-read.md`, agent-mail, outside git); the splice between them is seat-shadow's
    // FH-LEDGE-ROUTE-PC4 record (not read by this author).
    const feet: V3 = [1944.58, 119.96, 1381.81];
    const terrace = s.planner.locate(feet);
    expect(terrace, 'the terrace cell locates').not.toBeNull();
    expect([terrace!.x, terrace!.z], 'the drop read\'s cell').toEqual([198, 143]);
    expect(s.planner.traversable(terrace!)).toBe(true);
    const beach: AiLoc = { map: terrace!.map, x: 198, z: 151 };
    s.lead.feet = feet;
    s.frame();
    const trail = s.trail()!;
    // The trail as the page laid it: the beach cell, then the terrace cell, with no entry between (the splice).
    trail.points.length = 0;
    trail.add(beach, s.planner.width(beach));
    trail.add(terrace!, s.planner.width(terrace!));
    expect(trail.contains(terrace!), 'before the jump the follower would take the trail arm').toBe(true);
    // The follower's call, as HostageFollow makes it (hostageFollow.ts, `extend` with the corridor only on the trail).
    const follower = () => s.planner.extend([terrace!], terrace!, beach,
      trail.contains(terrace!) ? { corridor: (p: AiLoc) => trail.contains(p), trail: trail.points } : undefined);
    const before = follower();
    console.log(`FH-TRAIL D: before the jump extend -> ${before ? before.map((p) => `(${p.x},${p.z})`).join(' ') : 'null'}`);
    // The splice itself: with the trail arm, `extend` steps from the terrace cell straight to the beach cell, a pair 8
    // cells apart across the soil-0 band (FUN_0052bdf0's trail arm, `hostagePath.ts` `extend`: `canTravel` fails across
    // the band, both cells match their own trail entries, and `smooth` keeps a two-point route). Predicted by reading as
    // [(198,143), (198,151)]; this author's host could not run it -- the review's run settles it.
    const pairs = (before ?? []).slice(1).map((p, i) => [before![i]!, p] as const);
    const across = pairs.find(([a, b]) => a.x === 198 && a.z === 143 && b.x === 198 && b.z === 151);
    expect(across, 'before the jump: (198,143) then (198,151), the splice across the band').toBeDefined();
    expect(Math.abs(across![1].x - across![0].x) + Math.abs(across![1].z - across![0].z)).toBeGreaterThan(1);
    s.lead.launch = 7; s.lead.jumpBlend = true;
    s.frame();
    expect(trail.points.length, 'the launch empties the trail').toBe(0);
    expect(trail.contains(terrace!)).toBe(false);
    expect(follower(), 'no trail arm: the same answer as with no trail').toEqual(s.planner.extend([terrace!], terrace!, beach));
  });

  it('E, a return through a located non-walkable cell: "changed" is against the cell last appended (`+0xe8`), so walkable A -> non-walkable B -> A appends nothing, and under a jump blend clears nothing', () => {
    // r0001 FUN_005b7ba0: the test D:L471284-471286 compares the located cell's x/z with `+0xe8`, which only the walkable
    // add branch writes (D:L471318); a located non-walkable cell writes `+0xe4` alone (D:L471283) and appends nothing.
    const s = scene();
    const near = besideBlocked(s.planner, s.home, 40);
    expect(near, 'a located non-walkable cell beside a walkable cell within 40 cells of the hostage on MP71').not.toBeNull();
    const { path, b } = near!;
    const a = path.at(-1)!, back = path.at(-2)!;
    console.log(`FH-TRAIL E: A (${a.x},${a.z}) map ${a.map}, B (${b.x},${b.z}) word ${s.planner.word(b)}, ${path.length} cells from the hostage`);
    s.place(path[1]!);                                           // as A does: placed one cell from the hostage
    for (const c of path.slice(2)) s.stand(c, 3);
    const n = s.count();
    expect(n, 'every cell of the walk since the placement appended once').toBe(path.length - 1);
    // No jump blend: A -> B -> A appends nothing (B is not walkable; A is the cell last appended).
    s.stand(b, 3);
    expect(s.count(), 'on B: nothing appended').toBe(n);
    s.stand(a, 3);
    expect(s.count(), 'back on A: unchanged against `+0xe8`, nothing appended').toBe(n);
    // Under a jump blend (a fall, no launch): B then A again -- no append, so no clear.
    s.lead.jumpBlend = true;
    s.stand(b, 2);
    s.stand(a, 2);
    expect(s.count(), 'under a jump blend: no append on the return to A, so no clear').toBe(n);
    // A launch at A empties the trail (the forced add, then the clear); after it, B then A re-seeds nothing.
    s.lead.launch = 9;
    s.stand(a);
    expect(s.count(), 'the forced add and the clear').toBe(0);
    s.lead.launch = 0; s.lead.jumpBlend = false;
    s.stand(b, 2);
    s.stand(a, 2);
    expect(s.count(), 'no re-seed of the emptied trail on the return to A').toBe(0);
    s.stand(back);
    expect(s.count(), 'a new walkable cell starts it again').toBe(1);
  });
});
