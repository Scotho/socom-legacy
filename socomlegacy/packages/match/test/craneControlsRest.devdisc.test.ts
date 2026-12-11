import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { groundPolygons, headEye, headPoint, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ, type ServerEvent } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * LATER 2025 (1), R523 reading (A) (`CRANE_CONTROL_AT_REST_READING`, viewer `src/cranes.ts`; research 176 §9.2, §11;
 * reading, pending review): the room's hooks move `hookN` and nothing beside it. On the disc `hookN`, `hcont_N` and
 * `epan_N` are three sibling children of `worldmodel` (`MP81_GEO.ZED` through `parseSceneGraph` / `flattenScene`), and
 * `translate_hook_N` (`MZANIM.ZAR`) addresses `hookN` alone (r0001 `FUN_0025fe70` D:L109093, `FUN_0025f9b0` D:L108977 /
 * D:L108999). So the room's `CraneSet` (`room.ts`, built on the room's ground in the constructor, stepped each tick)
 * leaves each `epan_N` press polygon at its disc rest mid-leg, while the hook's own polygons travel; and a press on
 * the control where the disc placed it pauses the hook. The page side is pinned by viewer `test/cranes.test.ts`.
 *
 * Dev disc: `SOCOM_DISC`, or `SOCOM_PC_ROOT`'s `game/disc`, holding `RUN/MP81.ZDB`; skipped without it (a skip, not a pass).
 */

const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game', 'disc') : '';
const MP81 = DISC ? resolve(DISC, 'RUN/MP81.ZDB') : '';
const HAVE_MP81 = MP81 !== '' && existsSync(MP81);

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void {
    if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent);
  }
  close(): void { /* not used */ }
}

describe.skipIf(!HAVE_MP81)(`the room leaves MP81's crane controls at their disc rest${HAVE_MP81 ? '' : ' (RUN/MP81.ZDB absent: skipped)'}`, () => {
  it('mid-leg, every epan_N polygon is where the disc put it and each hook has travelled; a press on control 2 at rest pauses hook2', () => {
    const map = simMapFromBytes(new Uint8Array(readFileSync(MP81)), 'RUN/MP81.ZDB');
    expect(map.cranes).toHaveLength(3);
    const ground = map.ground!;
    const polys = groundPolygons(ground);
    const pointsUnder = (root: string): number[] => polys.filter((p) => p.path === root || p.path.startsWith(`${root}/`)).flatMap((p) => Array.from(p.points));
    const epanRest = [1, 2, 3].map((n) => pointsUnder(`worldmodel/epan_${n}`));
    for (const [i, rest] of epanRest.entries()) expect(rest.length, `epan_${i + 1} has a polygon`).toBeGreaterThan(0);
    const hookRest = [1, 2, 3].map((n) => pointsUnder(`worldmodel/hook${n}`));

    const room = new Room(map, null, { now: () => 0, random: () => 0.5, rules: 'respawn', roundSeconds: 600, launchCountdownS: 0 });
    const client = new Client();
    room.hello(1, client, { type: 'hello', version: PROTOCOL_VERSION, name: 'A', map: 'MP81', cranes: true }, '192.0.2.1');
    for (let i = 0; i < 5 * TICK_HZ; i++) room.step();

    const after = groundPolygons(room.map.ground!);
    const nowUnder = (root: string): number[] => after.filter((p) => p.path === root || p.path.startsWith(`${root}/`)).flatMap((p) => Array.from(p.points));
    for (let n = 1; n <= 3; n++) {
      const offset = room.cranes.state(n - 1).offset[2];
      expect(Math.abs(offset), `hook${n} is mid-leg`).toBeGreaterThan(50);
      expect(nowUnder(`worldmodel/epan_${n}`), `epan_${n} at its disc rest`).toEqual(epanRest[n - 1]);
      const hook = nowUnder(`worldmodel/hook${n}`);
      expect(hook[2]! - hookRest[n - 1]![2]!, `hook${n}'s polygon travelled with its offset`).toBeCloseTo(offset, 1);
    }

    // A press on control 2 where the disc placed it (`epan_2`, x 1118.335, z 1801.718), the hook mid-leg: the player on
    // the catwalk (`cell1_drydockcontrol/cat1_di`, y 65, x up to 1123.5; a wall stands at x 1119.5-1121.5 behind the
    // panel), 6 units on its -X side, facing +X.
    const p = room.player(1)!;
    p.sim.walker.place(1112.335, 70, 1801.718);
    p.sim.walker.state.yaw = 270;
    for (let i = 0; i < 40; i++) room.step();
    expect(p.alive).toBe(true);
    const feet = p.sim.walker.state;
    const body = {
      feet: [feet.x, feet.y, feet.z] as [number, number, number], yaw: feet.yaw, posture: p.sim.walker.posture,
      moveRoot: p.sim.moves?.rootY() ?? null, peek: p.sim.moves?.peek() ?? 0,
    };
    const head = headEye(room.map.grid, body.feet, headPoint(body), () => true);
    const action = map.meta!.actions.findIndex((a) => a.valve.toLowerCase() === 'crane_v2');
    expect(action).toBeGreaterThanOrEqual(0);
    const y = Math.max(69, Math.min(head[1], feet.y + 10, 82));
    const surface = { path: 'worldmodel/epan_2', point: [1118.335, y, 1801.718] as [number, number, number] };
    expect(room.cranes.state(1).paused).toBe(false);
    room.takeDrops();
    room.text(1, { type: 'action', seq: p.sim.seq, action, surface });
    expect(room.takeDrops(), JSON.stringify({ feet: body.feet, head, y })).toBeNull();
    expect(room.cranes.state(1).paused).toBe(true);
    expect(nowUnder('worldmodel/epan_2')).toEqual(epanRest[1]);
  }, 120_000);
});
