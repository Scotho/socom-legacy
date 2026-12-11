import { beforeAll, describe, expect, it } from 'vitest';
import { zonesOfKind, type AiZone } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simClipsFromBytes, simMapFromBytes, type SimMap } from '../../viewer/src/simMap';
import { DoorSet } from '../../viewer/src/doors';
import { GateSet, type GateSpec } from '../../viewer/src/gates';
import { groundPolygons, type GroundData } from '../../viewer/src/mover';
import { ROOM_SKIP_EFFECTS_READING, WorldState } from '../../viewer/src/worldState';
import { DT, walkHostageRoute, type RouteWalk } from './helpers/hostageRouteWalk';

/**
 * DT-T1 (MP11 DEATH TRAP's release; the lane plan's section 2): the three hostage routes walked with both lever gates
 * INTACT. `hostageTraversal.test.ts` breaches every access barrier with the disc's C4 before it walks, and on Death Trap
 * those barriers are the gates (`access1/gate_move1`, `access2/gate_move2`), so no other test walks a route with a gate
 * standing. Test adaptation (no original behaviour): the scripted leader and the production follower of
 * `./helpers/hostageRouteWalk` (that test's loop, moved verbatim), on the committed fixture `RUN/MP11.ZDB` -- loaded as
 * `viewer/test/gateHullRest.test.ts` loads it (`fixture`), so it runs on every box with no disc; the `.devdisc.` in the
 * name is the plan's, and this package's config includes it like any test.
 *
 * Both states load the map afresh (`simMapFromBytes`): the gate set slides the leaf in the kept hull (gateHullRest).
 * Preconditions, both: two gates; every access barrier (the traversal test's selection: a destructible whose program
 * executes a type-8 action) intact at the start and after the walks; the doors opened as the traversal test opens them.
 * - A, both gates SHUT: each route's outcome, stop point and contacts are printed (`DT-T1-A`), to be pinned by a
 *   follow-up commit after the first box run; a stall pressed on a shut gate is NOT a fault (the planner as read on
 *   MP71, LATER 1618). Hard: no leader or follower position crosses a shut leaf's plane inside the leaf's x/z extent.
 * - B, both gates LEVER-OPENED through `GateSet` (the room's construction, `room.ts`, the world's valves as its reader):
 *   each leaf at the open end, about -20 on world z (as `viewer/test/gatesDisc.test.ts`), the barriers still intact,
 *   and spawns 1, 2 and 3 each reach Safety inside the walk's tick bound (`DT-T1-B`).
 * A state B route not reached, or a body through a shut leaf in state A, is a RELEASE BLOCKER for MP11.
 */

const MP11 = fixture('RUN/MP11.ZDB');
const motion = fixture('RUN/MOTION_P.ZAR'), reader = fixture('RUN/READERC.ZAR');
const clips = motion && reader ? simClipsFromBytes(motion, reader) : null;
const READY = !!MP11 && !!clips;
const ABSENT = READY ? '' : `; ${FIXTURES_ABSENT}`;

type V3 = readonly number[];
const r1 = (v: V3): number[] => Array.from(v, (x) => Math.round(x * 10) / 10);

/**
 * A shut leaf as a plane: the leaf polygons (the gate owners', read as `gateHullRest.test.ts` reads them), their x/z box,
 * the thin axis of that box the plane (its middle), the long axis the extent a crossing must fall inside.
 */
interface Leaf { node: string; axis: 0 | 2; plane: number; lo: number; hi: number; minY: number; maxY: number }
function leafOf(ground: GroundData, spec: GateSpec): Leaf {
  const polys = groundPolygons(ground);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const o of spec.owners) {
    const owner = ground.owners[o]!;
    for (const p of polys.slice(owner.first, owner.first + owner.count)) {
      for (let k = 0; k + 2 < p.points.length; k += 3) {
        const x = p.points[k]!, y = p.points[k + 1]!, z = p.points[k + 2]!;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
    }
  }
  expect(Number.isFinite(minX), `${spec.node}: the leaf has polygons`).toBe(true);
  return maxX - minX <= maxZ - minZ
    ? { node: spec.node, axis: 0, plane: (minX + maxX) / 2, lo: minZ, hi: maxZ, minY, maxY }
    : { node: spec.node, axis: 2, plane: (minZ + maxZ) / 2, lo: minX, hi: maxX, minY, maxY };
}

/** Whether the step from `a` to `b` crosses the leaf plane at a point inside its extent. */
function crosses(leaf: Leaf, a: V3, b: V3): boolean {
  const da = a[leaf.axis]! - leaf.plane, db = b[leaf.axis]! - leaf.plane;
  if ((da < 0) === (db < 0)) return false;
  const other = leaf.axis === 0 ? 2 : 0, t = da / (da - db);
  const along = a[other]! + (b[other]! - a[other]!) * t;
  return along >= leaf.lo && along <= leaf.hi;
}

/** One state: a fresh map, its world, the barriers checked intact, the doors opened as the traversal test opens them. */
function prepare(): { map: SimMap; world: WorldState; barriers: string[]; safety: AiZone } {
  const map = simMapFromBytes(MP11!, 'RUN/MP11.ZDB');
  expect(map.gates ?? [], 'MP11: two lever gates').toHaveLength(2);
  expect(map.escortees).toHaveLength(3);
  const zones = zonesOfKind(map.ai!, 1).map(({ zone }) => zone);
  expect(zones.map((z) => z.name), 'MP11: one kind-1 zone, Safety').toEqual(['Safety']);
  const doors = new DoorSet(map.doors ?? [], map.ground);
  const world = new WorldState(map.meta!, map.ground, map.grid);
  world.skipEffects = ROOM_SKIP_EFFECTS_READING;
  world.applyInitial(); // As Room does: raw good/broken meshes are not all active together.
  // The traversal test's selection, by authored action linkage: on MP11 the gates.
  const barriers = world.health.list.filter(d => d.program.sequences.some(seq => seq.ops.some(op =>
    op.op === 'executeAction' && map.meta!.actions.some(a => a.typeCode === 8 && a.valve.toLowerCase() === op.anim.toLowerCase()))))
    .map((d) => d.targetPath);
  expect(barriers.length, 'MP11: the access barriers are selected').toBeGreaterThan(0);
  for (const b of barriers) expect(world.isActive(b), `MP11: barrier ${b} starts intact`).toBe(true);
  for (let i = 0; i < (map.doors?.length ?? 0); i++) if (!doors.state(i).open) doors.use(i);
  for (let i = 0; i < 600; i++) { doors.step(DT); world.step(DT); }
  for (const b of barriers) expect(world.isActive(b), `MP11: barrier ${b} still intact (never breached here)`).toBe(true);
  return { map, world, barriers, safety: zones[0]! };
}

const line = (tag: string, spawn: number, w: RouteWalk): string =>
  `${tag} spawn=${spawn} outcome=${w.outcome} ticks=${w.ticks} segment=${w.segment} leader=${JSON.stringify(r1(w.leader))} `
  + `follower=${JSON.stringify(r1(w.follower))} contacts=${JSON.stringify([...w.contacts].sort())}`;

describe.skipIf(!READY)(`DT-T1 state A: MP11 hostage routes with both lever gates SHUT (fixture${ABSENT})`, () => {
  let s: ReturnType<typeof prepare>;
  let leaves: Leaf[];
  beforeAll(() => {
    s = prepare();
    leaves = s.map.gates!.map((g) => leafOf(s.map.ground, g));
    for (const l of leaves) {
      console.log(`DT-T1-A leaf ${l.node} plane ${l.axis === 0 ? 'x' : 'z'}=${Math.round(l.plane * 10) / 10} extent ${Math.round(l.lo * 10) / 10}..${Math.round(l.hi * 10) / 10} y ${Math.round(l.minY * 10) / 10}..${Math.round(l.maxY * 10) / 10}`);
    }
  }, 60000);

  for (const startIndex of [0, 1, 2]) {
    it(`spawn ${startIndex + 1}: no leader or follower position passes a shut leaf; the outcome is recorded`, () => {
      const start = s.map.escortees![startIndex]!;
      const passed: string[] = [];
      let lastLeader: V3 = [...start.at], lastFollower: V3 = [...start.at];
      const walk = walkHostageRoute({
        map: s.map, stem: 'MP11', start, zone: s.safety, clips,
        observe: (leader, follower, tick) => {
          for (const l of leaves) {
            for (const [who, from, to] of [['leader', lastLeader, leader], ['follower', lastFollower, follower]] as const) {
              if (passed.length < 8 && crosses(l, from, to)) passed.push(`${who} through ${l.node} at tick ${tick}: ${JSON.stringify(r1(from))} -> ${JSON.stringify(r1(to))}`);
            }
          }
          lastLeader = [...leader]; lastFollower = [...follower];
        },
      });
      console.log(line('DT-T1-A', startIndex + 1, walk));
      expect(passed, `RELEASE BLOCKER: on MP11 a body passed through a SHUT gate leaf (the gate has no collision there), spawn ${startIndex + 1}`).toEqual([]);
    }, 60000);
  }

  it('the access barriers are still intact after the walks', () => {
    for (const b of s.barriers) expect(s.world.isActive(b), `MP11: barrier ${b} intact at the end of state A`).toBe(true);
  });
});

describe.skipIf(!READY)(`DT-T1 state B: MP11 hostage routes with both lever gates LEVER-OPENED (fixture${ABSENT})`, () => {
  let s: ReturnType<typeof prepare>;
  beforeAll(() => {
    s = prepare();
    // The room's construction (`room.ts`): the world's valves are the set's external reader (`set_accessN`, 0 here).
    const gates = new GateSet(s.map.gates!, s.map.ground, {}, (name) => s.world.valve(name));
    s.map.gates!.forEach((g, i) => {
      const owner = s.map.ground.owners[g.owners[0]!]!;
      const at = (): number[] => { const p = groundPolygons(s.map.ground)[owner.first]!.points; return [p[0]!, p[1]!, p[2]!]; };
      const p0 = at();
      const lever = g.levers[0]!.action;
      expect(gates.use(lever), `${g.node}: the lever takes the pull`).toBe(true);
      for (let k = 0; k < 1200 && gates.busy(lever); k++) gates.step(1 / 60);
      expect(gates.busy(lever), `${g.node}: the program ran out`).toBe(false);
      gates.offset(i).forEach((v, k) => expect(v, `${g.node}: offset ${k} at the open end`).toBeCloseTo(g.open[k]!, 6));
      const p1 = at(), moved = [p1[0]! - p0[0]!, p1[1]! - p0[1]!, p1[2]! - p0[2]!];
      expect(Math.abs(moved[0]!), `${g.node}: world x travel`).toBeLessThan(0.05);
      expect(Math.abs(moved[1]!), `${g.node}: world y travel`).toBeLessThan(0.01);
      expect(moved[2]!, `${g.node}: world z travel`).toBeCloseTo(-20, 2);
      console.log(`DT-T1-B gate ${g.node} offset=${JSON.stringify(r1(gates.offset(i)))} travel=${JSON.stringify(r1(moved))}`);
    });
    for (const b of s.barriers) expect(s.world.isActive(b), `MP11: barrier ${b} intact with the gates open`).toBe(true);
  }, 60000);

  for (const startIndex of [0, 1, 2]) {
    it(`spawn ${startIndex + 1} reaches Safety through the opened gates inside the tick bound`, () => {
      const walk = walkHostageRoute({ map: s.map, stem: 'MP11', start: s.map.escortees![startIndex]!, zone: s.safety, clips });
      console.log(line('DT-T1-B', startIndex + 1, walk));
      expect(walk.outcome, `RELEASE BLOCKER: on MP11 spawn ${startIndex + 1} did not reach Safety with both gates lever-opened `
        + `(${walk.outcome}); a lever-opened gate does not let the hostage out: ${JSON.stringify(walk.detail)}`).toBe('reached');
    }, 60000);
  }

  it('the access barriers are still intact after the walks', () => {
    for (const b of s.barriers) expect(s.world.isActive(b), `MP11: barrier ${b} intact at the end of state B`).toBe(true);
  });
});
