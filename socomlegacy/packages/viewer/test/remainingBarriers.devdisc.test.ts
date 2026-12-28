import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { groundGrid, TICK } from '../src/mover';
import { loadSimMap, type SimMap } from '../src/simMap';
import { forkGround, ROOM_SKIP_EFFECTS_READING, WorldState } from '../src/worldState';

/**
 * Placed access barriers on the disc (research 174 and the Guidance health records). A direct hit on a known
 * target exercises the room's persistent state. Approach, placement, blast reach and passage are separate checks.
 */
const DISC = process.env.SOCOM_DISC;
const BARRIERS = {
  MP61: ['access1', 'access2', 'access3', 'access4', 'access5', 'access6'],
  MP62: ['access1', 'access2'],
  MP73: ['access1', 'access2', 'access3'],
  MP82: ['access1', 'access2', 'access4'],
};

function fresh(map: SimMap, room: boolean): WorldState {
  if (!map.meta) throw new Error(`Missing map metadata for ${map.stem}`);
  const ground = forkGround(map.ground);
  const world = new WorldState(map.meta, ground, groundGrid(ground));
  if (room) world.skipEffects = ROOM_SKIP_EFFECTS_READING;
  world.applyInitial();
  return world;
}

for (const [id, names] of Object.entries(BARRIERS)) {
  const path = `RUN/${id}.ZDB`;
  const available = DISC && existsSync(resolve(DISC, path));
  it.skipIf(!available)(`${id} breaks each access barrier once in isolation, replicates it and restores both worlds`, async () => {
    const map = await loadSimMap(new FsAssetSource(DISC!), path);
    const room = fresh(map, true);
    const barriers = room.health.list.filter((d) => /^access\d+$/i.test(d.anim));
    expect(barriers.map((d) => d.anim).sort()).toEqual(names);

    function check(world: WorldState, phase: string, broken?: string): void {
      for (const d of barriers) {
        const intact = d.anim !== broken;
        expect({
          hp: world.health.hp(d.id),
          spent: world.health.isSpent(d.id),
          active: world.isActive(d.targetPath),
        }, `${phase} checking ${d.anim}`).toEqual({ hp: intact ? 1 : 0, spent: !intact, active: intact });
      }
    }

    check(room, 'initial room');
    for (const d of barriers) {
      expect(d.targetPath).toMatch(new RegExp(`^worldmodel/${d.anim}/.+/good_parts/di_good$`));
      const hit = () => room.health.hitAt(d.targetPath, { kind: 'explosion', rating: 18, modifier: 0, point: [0, 0, 0] });
      expect(hit(), d.anim).toEqual({ applied: true, died: true });
      for (let tick = 0; tick < 180; tick++) room.step(TICK);  // Three seconds for the barrier's sequence.
      check(room, `room after ${d.anim}`, d.anim);
      expect(hit(), `duplicate ${d.anim}`).toEqual({ applied: false, died: false });
      check(room, `duplicate ${d.anim}`, d.anim);

      const replica = fresh(map, false);
      check(replica, `fresh replica for ${d.anim}`);
      replica.applyWire(room.wireAll(), true);
      check(replica, `snapshot after ${d.anim}`, d.anim);
      // The snapshot already told the joiner of the death by turning the target off.
      expect(replica.takeDeath(d.id, true), d.anim).toBe(false);
      check(replica, `repeated death of ${d.anim}`, d.anim);

      room.reset();
      replica.reset();
      check(room, `room reset after ${d.anim}`);
      check(replica, `replica reset after ${d.anim}`);
    }
  }, 60_000);
}
