import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { probeFloor, type V3 } from '@s2u/scene';
import { DoorSet, doorInReach, PHASE_REST } from '../src/doors';
import { loadSimMap, type SimMap } from '../src/simMap';
import { crossing, swingToRest, type DoorFixture } from './helpers/doorFixture';

/**
 * Sandstorm and Guidance primary door uses (research 92, sections 2 and 6). On Sandstorm a building polygon
 * still intercepts the fixture's line through an open doorway. Measure walking on the live grid in both directions.
 * The offsets, floor tolerance and one second of walking are test geometry from doorFixture and chainDoors.
 */
const DISC = process.env.SOCOM_DISC;
const OFFSET = 10;
const WALK_TICKS = 60;

function approaches(map: SimMap, doors: DoorSet, index: number): DoorFixture[] {
  const node = doors.specs[index]!.node;
  const points = doors.leaf(index).flatMap((p) => Array.from(p));
  expect(points.length, node).toBeGreaterThan(0);
  const axes = [0, 1, 2].map((k) => points.filter((_, i) => i % 3 === k));
  const min = axes.map((a) => Math.min(...a)) as V3;
  const max = axes.map((a) => Math.max(...a)) as V3;
  const center = min.map((n, k) => (n + max[k]!) / 2) as V3;
  const axis = max[0] - min[0] < max[2] - min[2] ? 0 : 2;
  function endpoint(offset: number): V3 {
    const p: V3 = [...center];
    p[axis] += offset;
    const floor = probeFloor(map.grid, p[0], min[1] + 2, p[2]);
    if (!floor) throw new Error(`${node} has no floor at offset ${offset}`);
    p[1] = floor.y;
    expect(doorInReach(doors, index, p), `${node} reach at ${offset}`).toBe(true);
    return p;
  }
  const from = endpoint(-OFFSET), to = endpoint(OFFSET);
  expect(Math.abs(from[1] - to[1]), node).toBeLessThanOrEqual(4);
  const f: DoorFixture = { index, node, from, to, center, axis, sign: 1, offset: OFFSET };
  return [f, { ...f, from: to, to: from, sign: -1 }];
}

for (const [id, name, count] of [['MP73', 'Sandstorm', 7], ['MP82', 'Guidance', 9]] as const) {
  const path = `RUN/${id}.ZDB`;
  const available = DISC && existsSync(resolve(DISC, path));
  it.skipIf(!available)(`${name} (${id}) walks both ways through each open door and stops again on close and reset`, async () => {
    const map = await loadSimMap(new FsAssetSource(DISC!), path);
    const doors = new DoorSet(map.doors ?? [], map.ground);
    expect(doors.count).toBe(count);
    const initial = doors.wire();
    for (let i = 0; i < count; i++) {
      const paths = approaches(map, doors, i);
      const node = doors.specs[i]!.node;
      function check(phase: string, open: boolean): void {
        const label = `${node} ${phase}`;
        for (const f of paths) {
          const distance = crossing(map, f, WALK_TICKS, map.grid);
          const walked = expect(distance, `${label} direction ${f.sign}`);
          if (open) walked.toBeGreaterThan(0);
          else walked.toBeLessThan(0);
        }
        expect(doors.state(i), label).toMatchObject({ open, busy: false });
        const snapshot = doors.wire();
        expect(snapshot[i]?.phase, label).toBe(PHASE_REST);
        const replica = new DoorSet(doors.specs, null);
        replica.applyWire(snapshot);
        expect(replica.wire(), label).toEqual(snapshot);
        expect(replica.state(i), label).toEqual(doors.state(i));
      }

      check('initial', false);
      for (const phase of ['open', 'closed', 'reopened']) {
        expect(doors.use(i), `${node} ${phase}`).toBe(true);
        swingToRest(doors, i);
        check(phase, phase !== 'closed');
      }
      doors.reset();
      check('reset', false);
      expect(doors.wire(), node).toEqual(initial);
    }
  }, 60_000);
}
