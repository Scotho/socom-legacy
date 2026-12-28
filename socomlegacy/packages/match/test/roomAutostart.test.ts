import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../../viewer/src/sim';
import { Room } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * LATER 409 (AS-1; research 237 §0.2) in the room on Desert Glory's fixture: the page runs the autostart programs
 * (`WorldState.startAutostarts`, its `runAutostartPrograms` set in `buildPageWorld` and `/testroom`'s `show`); the room's
 * world leaves the flag unset, so its wire stays the opening fold (`AUTOSTART_RESET_READING`, PF.R26) at load and after
 * the reset, and none of MP6's autostarts (`mp6_parent`, `mp6_battlesounds`) runs in it.
 */

const MP6 = fixture('RUN/MP6.ZDB');

describe(`AS-1: the room runs no autostart program${MP6 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.skipIf(!MP6)('MP6: the room\'s world keeps the opening fold at load and at the reset, no autostart running', () => {
    const map = forkSimMap(simMapFromBytes(MP6!, 'RUN/MP6.ZDB'));
    let now = 0;
    const room = new Room(map, null, { now: () => now, random: () => 0, launchCountdownS: 0, roundSeconds: 10 });
    const flash = map.meta!.instances.find((i) => i.node.toLowerCase() === 'flsh1a1')!.path;
    expect(room.world.runAutostartPrograms).toBe(false);
    const quiet = (): void => {
      for (const name of ['mp6_parent', 'mp6_battlesounds']) expect(room.world.running(name), name).toBe(false);
      expect(room.world.isActive(flash)).toBe(false);                 // the opening fold (mp6_battlesounds' opening off)
    };
    for (let i = 0; i < 60; i++) { now += 50; room.step(); }
    quiet();
    room.world.reset();                                                // the round's reset (`startRound`)
    for (let i = 0; i < 60; i++) { now += 50; room.step(); }
    quiet();
  });
});
