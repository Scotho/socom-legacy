import { expect } from 'vitest';
import { zoneContains, type AiLoc, type AiZone } from '@s2u/scene';
import type { simClipsFromBytes, SimMap } from '../../../viewer/src/simMap';
import { groundPolygons, Walker } from '../../../viewer/src/mover';
import { Traversal } from '../../../viewer/src/traversal';
import { FOLLOW_RULES_READING, FollowTrail, HostageFollow, type FollowLeader } from '../../src/hostageFollow';
import { HostagePathPlanner } from '../../src/hostagePath';
import { HostageObstacles } from '../../src/hostageObstacles';
import type { HostageActor } from '../../src/hostageActors';
import { planFixtureLeaderRoute } from './hostageLeaderRoute';
import { sampleFixtureLeader } from './hostageLeaderSample';

/**
 * Test adaptation (no original behaviour): the scripted leader and the production follower walking one hostage route,
 * moved verbatim out of `../hostageTraversal.test.ts` (DT-T1, MP11 DEATH TRAP's release) so the intact-gates test
 * (`../hostageGatesIntactMp11.devdisc.test.ts`) walks the same routes with the same driver. Where the traversal test threw
 * on a stall or asserted the tick bound, the walk RETURNS the outcome, the bodies, the leader's wall contacts and the
 * object that test's failure message printed (`detail`), so a caller decides what a stall means. The fixture budgets
 * below are the traversal test's, unchanged.
 */
export const DT = 1 / 30, LEADER_SPEED = 45, MAX_LEAD = 100, STALL_TICKS = 300, MAX_TICKS = 18000;
// LATER 1232 (coreB's rule, folded here): ticks without progress before a detour waypoint the scripted leader is pressed
// against counts as reached. A test budget, well inside the 300-tick STALL_TICKS throw (no fresh detour is planned while a
// detour waypoint is pending: the detour trigger needs an empty bypass).
export const PRESSED_TICKS = 30;
export const gap = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
// Test-only route planning: sample real Walker moves around an AI waypoint that a player cannot
// occupy. Probe walkers are disposable; the actual leader replays every returned segment through
// normal movement, and the follower is never moved by this search. Limits are fixture budgets.
// A waypoint is reached on its own storey only: its cell's sub-map against the walked point's located one (the
// planner's stacked-map selection, FUN_0052dc70 D:L397225-397428). An XZ-only match took MP11's upper-floor route point
// (1416,-100,554) from the floor 40 below and resumed the route there, off the authored cells (DF-3, 2026-11-08).
export function detour(map: SimMap, planner: HostagePathPlanner, from: number[],
  targets: readonly (readonly number[])[], targetCells: readonly AiLoc[]) {
  type Node = { at: number[]; parent: Node | null; cost: number; score: number };
  const heuristic = (at: number[]) => Math.min(...targets.map(t => gap(at, t)));
  const open: Node[] = [{ at: from, parent: null, cost: 0, score: heuristic(from) }], visited = new Map<string, number>();
  const key = (p: number[]) => `${Math.round((p[0]! - from[0]!) / 5)},${Math.round(p[1]! / 5)},${Math.round((p[2]! - from[2]!) / 5)}`;
  visited.set(key(from), 0);
  for (let count = 0; open.length && count < 4000; count++) {
    open.sort((a, b) => b.score - a.score);
    const node = open.pop()!;
    if (node.cost > visited.get(key(node.at))!) continue;
    const storey = planner.locate(node.at as [number, number, number])?.map;
    const reached = targets.findIndex((t, k) => gap(node.at, t) < 4 && storey === targetCells[k]!.map);
    if (reached >= 0) {
      const path: number[][] = [];
      for (let n: Node | null = node; n?.parent; n = n.parent) path.push(n.at);
      return { path: path.reverse(), reached };
    }
    for (const [dx, dz] of [[-5, 0], [5, 0], [0, -5], [0, 5], [-5, -5], [-5, 5], [5, -5], [5, 5]]) {
      const end = [node.at[0]! + dx!, node.at[1]!, node.at[2]! + dz!];
      if (gap(end, from) > 200) continue;
      const probe = new Walker(map.grid);
      if (!probe.place(node.at[0]!, node.at[1]!, node.at[2]!)) continue;
      for (let step = 0; step < 5 && !probe.airborne; step++) probe.glide(dx! / 5, dz! / 5);
      if (probe.airborne) continue; // Search only walks; the actual player's offered climbs are separate.
      const at = [probe.state.x, probe.state.y, probe.state.z];
      if (gap(at, end) > 0.5) continue;
      const cost = node.cost + Math.hypot(dx!, dz!), k = key(at);
      if ((visited.get(k) ?? Infinity) <= cost) continue;
      visited.set(k, cost); open.push({ at, parent: node, cost, score: cost + heuristic(at) });
    }
  }
  return null;
}

export type RouteWalkOutcome = 'reached' | 'leaderStalled' | 'followerStalled' | 'timeout';

export interface RouteWalkInput {
  map: SimMap;
  /** The map's stem, for the failure detail. */
  stem: string;
  start: NonNullable<SimMap['escortees']>[number];
  zone: AiZone;
  clips: ReturnType<typeof simClipsFromBytes> | null;
  /** Each tick, after the follower's step: both bodies' feet (the intact-gates test's crossing check). Optional. */
  observe?: (leader: readonly number[], follower: readonly number[], tick: number) => void;
}

export interface RouteWalk {
  outcome: RouteWalkOutcome;
  /** The bodies' feet where the walk ended. */
  leader: number[];
  follower: number[];
  /** The leader's wall contacts on its last tick (poly paths, distinct). */
  contacts: string[];
  /** The route point the leader was aiming for. */
  segment: number;
  /** Ticks stepped. */
  ticks: number;
  /** What `../hostageTraversal.test.ts` printed for this outcome before the move ({} when reached). */
  detail: Record<string, unknown>;
}

/** One route walked: the traversal test's loop, verbatim, returning where it threw or asserted. */
export function walkHostageRoute({ map, stem, start, zone, clips, observe }: RouteWalkInput): RouteWalk {
  const obstacles = new HostageObstacles(), planner = new HostagePathPlanner(map.ai!, obstacles);
  // A geometric zone centre can be nonwalkable (Fish Hook Safety). Select the
  // nearest authored traversable cell, in stable row order, without changing the map.
  const centre = { x: zone.corner.x + (zone.width >> 1), z: zone.corner.z + (zone.height >> 1) };
  const candidates = Array.from({ length: zone.width * zone.height }, (_, i) => ({
    map: zone.corner.map, x: zone.corner.x + i % zone.width, z: zone.corner.z + Math.floor(i / zone.width),
  })).filter(p => planner.traversable(p)).sort((a, b) =>
    Math.hypot(a.x - centre.x, a.z - centre.z) - Math.hypot(b.x - centre.x, b.z - centre.z));
  expect(candidates.length).toBeGreaterThan(0);
  const target = candidates[0]!;
  // Test-only human-leader itinerary. MP53/MP82 full crossings exceed the original closed
  // capacity (24577 pops, cap24576), although short FOLLOW legs use that capacity normally.
  // Keep the original planner first (the existing extraction/Mixer routes); fallback only
  // supplies the leader's points, never a follower route or an altered gameplay limit.
  const authored = planner.plan(start.loc, target);
  const fallback = authored ? null : planFixtureLeaderRoute(planner, start.loc, target, 150000);
  const route = authored ?? (fallback ? { points: fallback, cost: 0 } : null);
  expect(route, `${start.name}: no route to ${zone.name}`).not.toBeNull();
  // Continue inside the zone after its centre, so the original trailing formation and
  // arrival radius do not leave the follower outside a narrow zone (MP6). This is a
  // bounded fixture path choice, not a change to FOLLOW's spacing or rescue rules.
  const previousCell = route!.points.at(-2) ?? start.loc;
  const dx = target.x - previousCell.x, dz = target.z - previousCell.z, length = Math.hypot(dx, dz);
  let runway = target;
  for (let n = 1; length > 0 && n <= 8; n++) {
    const candidate = { ...target, x: target.x + Math.round(dx / length * n), z: target.z + Math.round(dz / length * n) };
    if (!zoneContains(zone, candidate) || !planner.traversable(candidate) || !planner.canTravel(target, candidate)) break;
    runway = candidate;
  }
  const points = [start.at, ...route!.points.map(p => planner.point(p)), planner.point(runway)];
  const pointCells: AiLoc[] = [start.loc, ...route!.points, runway];
  const actorViews = (): HostageActor[] => [
    { id: leader.id, alive: true, cell: obstacles.actorCell(leader.id), velocity: [leaderWalker.state.vx, leaderWalker.state.vy, leaderWalker.state.vz],
      position: leader.feet, rawCell: planner.locate(leader.feet), ai: false, stance: leader.stance, excluded: false, yieldTo: null, probeRefused: false },
    { id: 240, alive: true, cell: obstacles.actorCell(240), velocity: follower.bodyVelocity,
      position: follower.feet, rawCell: planner.locate(follower.feet),
      ai: true, stance: follower.stance, excluded: false, yieldTo: follower.yieldTo, probeRefused: false },
  ];
  const follower: HostageFollow = new HostageFollow(planner, map.grid, [...start.at], start.yaw, map.defaultMaterial, clips,
    { id: 240, actors: actorViews }), trail = new FollowTrail();
  const leaderWalker = new Walker(map.grid);
  leaderWalker.place(...start.at);
  const leaderMoves = new Traversal(map.grid, groundPolygons(map.ground));
  leaderMoves.setClips(clips!.clips, clips!.table);
  leaderWalker.actionRoots = clips!.roots;
  leaderWalker.driver = leaderMoves;
  const leader: FollowLeader = { id: 1, feet: [...start.at], yaw: 0, velocity: [0, 0, 0], topSpeed: 65, stance: 0 };
  let segment = 1, stalled = 0, anchor = follower.feet, reached = false;
  let leaderStalled = 0, leaderAimKey = '', leaderBest = Infinity;
  let bypass: number[][] = [], bypassResume = 0, detours = 0, bypassGoal: readonly number[] = [], bypassGoalMap = -1;
  let ticks = 0;
  const ended = (outcome: RouteWalkOutcome, detail: Record<string, unknown>): RouteWalk => ({
    outcome, leader: [...leader.feet], follower: [...follower.feet],
    contacts: [...new Set(leaderWalker.wallHits().map(h => h.poly.path))], segment, ticks, detail,
  });
  for (let tick = 0; tick < MAX_TICKS; tick++) {
    ticks = tick + 1;
    const moving = segment < points.length && gap(leader.feet, follower.feet) < MAX_LEAD;
    const body = leaderWalker.state;
    // Test driver presses the existing player action only when the real contact offers it.
    if (moving && leaderMoves.climbPrompt()) leaderMoves.action();
    if (moving && !leaderMoves.busy()) {
      const next = bypass[0] ?? points[segment]!, dx = next[0]! - body.x, dz = next[2]! - body.z;
      if (dx || dz) leader.yaw = Math.atan2(-dx, -dz) * 180 / Math.PI;
      body.yaw = leader.yaw;
    }
    // Use the normal input/tick lifecycle so contact records, climb gates, falls and
    // velocity carry run exactly as for a player. Steering the input is the adaptation.
    leaderWalker.tick({ forward: moving ? LEADER_SPEED / 65 : 0, right: 0, boost: false }, DT);
    leader.feet = [body.x, body.y, body.z];
    // Five-unit test waypoint tolerance: a physical capsule need not occupy an exact
    // cell centre beside a jamb. This only advances the aim; it never bypasses collision.
    if (bypass.length) {
      // LATER 1232 (coreB's rule): a detour waypoint the body is pressed against counts as reached -- within the
      // detour's five units and on its storey (DF-3's rule for the detour's goal), touching any wall this tick, and
      // without progress toward it for PRESSED_TICKS. Detour points only; route points advance at 5 u already. On MP11
      // spawn 2 detour 2's waypoint (1350.3, 548.8) lies where the body, held off worldmodel/g392_1, never comes within 1 u.
      const b = bypass[0]!, d = gap(leader.feet, b);
      const sameStorey = planner.locate(leader.feet as [number, number, number])?.map === planner.locate(b as [number, number, number])?.map;
      const pressed = d < 5 && sameStorey && leaderWalker.wallHits().length > 0 && leaderStalled >= PRESSED_TICKS;
      if (d < 1 || pressed) bypass.shift();
      // The detour's own waypoint within the same five units, on its storey, ends the detour as the plain advance
      // would: a probe's last step can sit against a jamb the scripted body stands off (MP11's g339_1, DF-3).
      if (bypass.length && gap(leader.feet, bypassGoal) < 5 && planner.locate(leader.feet)?.map === bypassGoalMap) bypass = [];
      if (!bypass.length) segment = bypassResume;
    } else if (segment < points.length && gap(leader.feet, points[segment]!) < 5) segment++;
    // LATER 1231: the leader has stalled while it makes no PROGRESS toward its aim (the next detour waypoint, else the
    // next route point): sliding back and forth along a wall is no progress. "Moved 1 u from the anchor" reset on every
    // slide, so on MP11 at (1077, 602), against worldmodel/fence and land_20, the detour never fired and the follower
    // idled beside a leader that did not move on (spawns 1 and 3).
    {
      const aim = bypass[0] ?? points[segment], aimKey = aim ? aim.join(',') : '', toAim = aim ? gap(leader.feet, aim) : 0;
      if (!moving || aimKey !== leaderAimKey || toAim <= leaderBest - 1) {
        leaderAimKey = aimKey; leaderBest = toAim; leaderStalled = 0;
      } else leaderStalled++;
    }
    if (leaderStalled === 60 && !bypass.length && detours < 8) {
      // Besides the next eight waypoints, authored cells along the current leg every 20 units inside the search's
      // reach: a leg longer than the reach (MP11's 230-unit climb at (1280,79,1462)) otherwise offers no target.
      const next = points[segment]!, leg = gap(leader.feet, next), along: number[][] = [], alongCells: AiLoc[] = [];
      for (let d = 20; d < leg && d <= 180; d += 20) {
        const t = d / leg, p = [0, 1, 2].map(i => leader.feet[i]! + (next[i]! - leader.feet[i]!) * t);
        const c = planner.locate(p as [number, number, number]);
        if (c && planner.traversable(c)) { along.push(p); alongCells.push(c); }
      }
      const goals = [...along, ...points.slice(segment, segment + 8)], goalCells = [...alongCells, ...pointCells.slice(segment, segment + 8)];
      const alternate = detour(map, planner, [...leader.feet], goals, goalCells);
      if (alternate?.path.length) {
        bypass = alternate.path; detours++;
        bypassResume = alternate.reached < along.length ? segment : segment + alternate.reached - along.length + 1;
        bypassGoal = goals[alternate.reached]!; bypassGoalMap = goalCells[alternate.reached]!.map;
        leaderStalled = 0; leaderBest = Infinity;
      }
    }
    if (leaderStalled >= STALL_TICKS) return ended('leaderStalled', {
      stem, spawn: start.name, zone: zone.name, tick, segment, next: route!.points[segment - 1],
      leader: leader.feet, follower: follower.feet, climb: leaderMoves.climbPrompt(),
      contacts: [...new Set(leaderWalker.wallHits().map(h => h.poly.path))],
    });
    const cell = sampleFixtureLeader(body, leader, planner, trail, DT);
    expect(cell, 'scripted leader left the authored AI map').not.toBeNull();
    // Same retained-cell occupancy binding as ExtractionAuthority; both bodies remain physical.
    if (planner.traversable(cell!)) obstacles.moveActor(leader.id, cell!);
    const followerCell = planner.locate(follower.feet);
    if (followerCell && planner.traversable(followerCell)) obstacles.moveActor(240, followerCell);
    follower.step(DT, leader, trail, 0);
    const movedCell = planner.locate(follower.feet);
    if (movedCell && planner.traversable(movedCell)) obstacles.moveActor(240, movedCell);
    expect([...follower.feet, ...follower.velocity].every(Number.isFinite)).toBe(true);
    observe?.(leader.feet, follower.feet, tick);
    const at = planner.locate(follower.feet);
    if (at && zoneContains(zone, at)) { reached = true; break; }
    if (trail.length < FOLLOW_RULES_READING.trailStart || gap(anchor, follower.feet) >= 1) {
      anchor = follower.feet; stalled = 0;
    } else stalled++;
    if (stalled >= STALL_TICKS) return ended('followerStalled', { stem, spawn: start.name, zone: zone.name,
      tick, segment, next: route!.points[segment - 1], follower: follower.feet, leader: leader.feet,
      location: at, sub: follower.sub, goal: follower.goal, velocity: follower.velocity, traversal: follower.traversalPose });
  }
  if (reached) return ended('reached', {});
  return ended('timeout', { stem, spawn: start.name, zone: zone.name,
    segment, next: points[segment], bypass: bypass[0], detours, leader: leader.feet, follower: follower.feet,
    location: planner.locate(follower.feet), sub: follower.sub, goal: follower.goal, velocity: follower.velocity, traversal: follower.traversalPose,
  });
}
