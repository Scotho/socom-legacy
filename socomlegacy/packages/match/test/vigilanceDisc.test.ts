import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { Zar } from '@s2u/archive';
import { parseMissionList } from '@s2u/scene';
import { gameTypeOf, loadKitSource, loadSimMap } from '../../viewer/src/sim';
import { Room } from '../src/room';
import { PreMatch } from '../src/gameLobby';
import { RoomBots, warmBotNavigation } from '../src/roomBots';
import { validateBotNavigation } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';

const root = process.env.S2U_TEST_FIXTURES, nav = process.env.S2U_BOT_NAV_DIR;
const ready = !!root && !!nav && existsSync(join(root, 'RUN/MP51.ZDB')) && existsSync(join(root, 'RUN/READERC.ZAR')) && existsSync(join(nav, 'MP51.json'));

describe.skipIf(!ready)('Vigilance disc-backed bot readiness (requires extracted disc and prepared MP51 graph)', () => {
  it('uses the actual mission type and its own validated navigation to admit a respawn room', async () => {
    const source = new FsAssetSource(root!);
    const missions = parseMissionList(Zar.parse(await source.read('RUN/READERC.ZAR')));
    expect(missions.get('MP51')?.type).toBe(5);
    const map = { ...await loadSimMap(source, 'RUN/MP51.ZDB', await loadKitSource(source)), gameType: gameTypeOf('MP51', missions) };
    const graph = validateBotNavigation(map, JSON.parse(readFileSync(join(nav!, 'MP51.json'), 'utf8')));
    expect(graph).not.toBeNull();
    expect(frostfireOpeningProfile(map, graph!)).toBeUndefined();
    await warmBotNavigation('MP51');
    const room = new Room(map, null, { rules: 'respawn', heldLaunch: true });
    expect(RoomBots.for(room, new PreMatch(1), 16, () => {})).not.toBeNull();
    const classic = new Room(map, null, { rules: 'classic', heldLaunch: true });
    expect(RoomBots.for(classic, new PreMatch(1), 16, () => {})).toBeNull();
  }, 60_000);
});
